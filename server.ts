import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { jsPDF } from 'jspdf';
import nodemailer from 'nodemailer';
import cron from 'node-cron';
import {
  buildAllCommercialsPeriodDataset,
  checkDbHealth,
  getAdminAuthRow,
  getAdminProfile,
  getDbEngine,
  getSecondaryAdminProfile,
  getSupabase,
  getSupabaseHost,
  getWeeklySchedule,
  hashPassword,
  initDatabase,
  insertAdminAuthRow,
  isMissingTableError,
  listAllCommercials,
  mapCommercialRowToProfile,
  setDashboardLayout,
  setWeeklySchedule,
  signSessionToken,
  throwSupabaseError,
  verifyPassword,
  verifySessionToken,
  type AdminAccountRow,
  type CommercialAccountRow,
} from './server/db.ts';

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const ai = GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

interface AuthedUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'commercial';
}

interface AuthedRequest extends Request {
  authUser?: AuthedUser;
}

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function clampInt(val: unknown, min = 0, max = 10_000_000_000): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.round(Math.min(max, Math.max(min, n)));
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

async function resolveBearerUser(token: string): Promise<AuthedUser | null> {
  const session = verifySessionToken(token);
  if (!session) return null;
  if (session.uid === 'admin_root') {
    return {
      uid: 'admin_root',
      email: session.email,
      displayName: session.displayName,
      role: 'admin',
    };
  }
  const sb = getSupabase();
  if (session.uid.startsWith('adm_')) {
    const { data, error } = await sb
      .from('admin_accounts')
      .select('id, login, display_name, status')
      .eq('id', session.uid)
      .maybeSingle();
    if (error || !data || data.status !== 'active') return null;
    return {
      uid: String(data.id),
      email: 'admin@tajplast.local',
      displayName: String(data.display_name),
      role: 'admin',
    };
  }
  const { data, error } = await sb
    .from('commercial_accounts')
    .select('id, email, display_name, role, status')
    .eq('id', session.uid)
    .maybeSingle();
  if (error || !data || data.status !== 'active') return null;
  return {
    uid: String(data.id),
    email: String(data.email),
    displayName: String(data.display_name),
    role: data.role === 'admin' ? 'admin' : 'commercial',
  };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const user = await resolveBearerUser(token);
    if (!user) {
      res.status(401).json({ error: 'Session expirée ou compte inactif.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Accès réservé à l’administrateur.' });
    return;
  }
  next();
}

interface ReportRepSummary {
  displayName: string;
  region?: string;
  monthlyQuota: number;
  closedRevenue: number;
  pipelineRevenue: number;
  opportunitiesCount: number;
  reportsCount: number;
  tasksCompleted: number;
  tasksPending: number;
}

interface WeeklyPoint {
  label: string;
  revenue: number;
  opportunities: number;
  reports: number;
}

interface ReportSnapshot {
  periodType?: 'semaine' | 'mois';
  periodLabel: string;
  generatedByName: string;
  reps: ReportRepSummary[];
  weeklySeries: WeeklyPoint[];
  stageBreakdown: { stage: string; count: number; amount: number }[];
  recentFieldNotes: { rep: string; company: string; sentiment: string; summary: string }[];
  aiSummary?: string;
}

function buildExecutivePdfBuffer(snapshot: ReportSnapshot): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 16;
  let y = 18;

  // Header band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  const titleTag = snapshot.periodType === 'mois' ? 'RAPPORT MENSUEL' : 'RAPPORT HEBDOMADAIRE';
  doc.text(`GESTION ET SUIVI DES COMMERCIAUX — ${titleTag}`, margin, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Période : ${snapshot.periodLabel}  ·  Préparé par : ${snapshot.generatedByName}`, margin, 22);
  doc.text(
    `Généré le ${new Date().toLocaleDateString('fr-FR')} à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`,
    margin,
    27.5
  );

  y = 42;

  const totalWon = snapshot.reps.reduce((s, r) => s + r.closedRevenue, 0);
  const totalQuota = snapshot.reps.reduce((s, r) => s + r.monthlyQuota, 0);
  const totalPipe = snapshot.reps.reduce((s, r) => s + r.pipelineRevenue, 0);
  const totalReports = snapshot.reps.reduce((s, r) => s + r.reportsCount, 0);
  const attainment = totalQuota > 0 ? Math.round((totalWon / totalQuota) * 100) : 0;

  const kpis = [
    { label: 'CA Réalisé', value: `${Math.round(totalWon).toLocaleString('fr-FR')} FCFA` },
    { label: 'Atteinte Objectifs', value: `${attainment} %` },
    { label: 'Prospection Est.', value: `${Math.round(totalPipe).toLocaleString('fr-FR')} FCFA` },
    { label: 'Comptes-Rendus', value: `${totalReports}` },
  ];

  const boxW = (pageWidth - margin * 2 - 9) / 4;
  kpis.forEach((k, idx) => {
    const x = margin + idx * (boxW + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, boxW, 20, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(k.label, x + 3, y + 6.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(k.value, x + 3, y + 14.5);
  });

  y += 28;

  // Chart 1: Performance par commercial vs Objectif
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Performance Individuelle par Commercial vs Objectifs', margin, y);
  y += 6;

  if (snapshot.reps.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Aucun compte commercial enregistré sur la période.', margin, y + 3);
    y += 10;
  } else {
    const maxRepVal = Math.max(
      1,
      ...snapshot.reps.map((r) => Math.max(r.monthlyQuota, r.closedRevenue, 1000))
    );
    const barAreaX = margin + 44;
    const barMaxW = pageWidth - margin - barAreaX - 34;

    snapshot.reps.slice(0, 12).forEach((rep) => {
      if (y > 260) {
        doc.addPage();
        y = 20;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(51, 65, 85);
      doc.text(rep.displayName.slice(0, 22), margin, y + 4.5);

      const quotaW = Math.max(4, (rep.monthlyQuota / maxRepVal) * barMaxW);
      doc.setFillColor(226, 232, 240);
      doc.rect(barAreaX, y, quotaW, 5.5, 'F');

      const wonW = Math.min(barMaxW, (rep.closedRevenue / maxRepVal) * barMaxW);
      doc.setFillColor(37, 99, 235);
      doc.rect(barAreaX, y, Math.max(2, wonW), 5.5, 'F');

      const pct = rep.monthlyQuota > 0 ? Math.round((rep.closedRevenue / rep.monthlyQuota) * 100) : 0;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${Math.round(rep.closedRevenue).toLocaleString('fr-FR')} FCFA (${pct}%)`,
        barAreaX + barMaxW + 2,
        y + 4.3
      );
      y += 9;
    });
  }

  y += 6;

  // Chart 2: Bar chart over period
  if (y > 215) {
    doc.addPage();
    y = 20;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Évolution des Revenus sur la Période', margin, y);
  y += 6;

  const chartH = 34;
  const chartW = pageWidth - margin * 2;
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.rect(margin, y, chartW, chartH + 10, 'FD');

  const points = snapshot.weeklySeries.slice(-8);
  const maxWeekRev = Math.max(1, ...points.map((p) => p.revenue));
  const colSlot = chartW / Math.max(1, points.length);

  points.forEach((pt, idx) => {
    const cx = margin + idx * colSlot + colSlot * 0.25;
    const bw = colSlot * 0.5;
    const bh = Math.max(2, (pt.revenue / maxWeekRev) * (chartH - 10));
    const by = y + chartH - bh - 2;
    doc.setFillColor(15, 23, 42);
    doc.rect(cx, by, bw, bh, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(pt.label, cx, y + chartH + 5);
    doc.text(`${Math.round(pt.revenue / 1000)}k F`, cx, by - 1.5);
  });

  y += chartH + 18;

  if (snapshot.stageBreakdown.length > 0) {
    if (y > 235) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    doc.text('3. Répartition Financière & Recouvrement (FCFA)', margin, y);
    y += 6;

    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, pageWidth - margin * 2, 7, 'F');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text('Catégorie', margin + 3, y + 4.8);
    doc.text('Volume', margin + 82, y + 4.8);
    doc.text('Montant Cumulé', margin + 125, y + 4.8);
    y += 8;

    snapshot.stageBreakdown.forEach((st) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(st.stage, margin + 3, y + 4);
      doc.text(String(st.count), margin + 82, y + 4);
      doc.text(`${Math.round(st.amount).toLocaleString('fr-FR')} FCFA`, margin + 125, y + 4);
      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y + 6, pageWidth - margin, y + 6);
      y += 6.5;
    });
    y += 6;
  }

  if (snapshot.aiSummary) {
    if (y > 220) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    doc.text('4. Synthèse Analytique IA & Recommandations Direction', margin, y);
    y += 6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const cleanText = snapshot.aiSummary
      .replace(/[#*`]/g, '')
      .replace(/\n{3,}/g, '\n\n');
    const lines = doc.splitTextToSize(cleanText, pageWidth - margin * 2);
    for (const line of lines) {
      if (y > 276) {
        doc.addPage();
        y = 20;
      }
      doc.text(line, margin, y);
      y += 4.6;
    }
  }

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

let scheduledWeeklyConfig: {
  enabled: boolean;
  recipientEmails: string[];
  latestSnapshot: ReportSnapshot | null;
} = {
  enabled: false,
  recipientEmails: [],
  latestSnapshot: null,
};

function encodeMimeWordUtf8(text: string): string {
  return `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function wrapBase64(b64: string, lineLength = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += lineLength) {
    lines.push(b64.slice(i, i + lineLength));
  }
  return lines.join('\r\n');
}

function buildRawGmailMimeMessage(params: {
  to: string[];
  subject: string;
  text: string;
  filename: string;
  pdfBuffer: Buffer;
}): string {
  const boundary = `----=_Part_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const lines = [
    `To: ${params.to.join(', ')}`,
    `Subject: ${encodeMimeWordUtf8(params.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(params.text, 'utf8').toString('base64')),
    '',
    `--${boundary}`,
    `Content-Type: application/pdf; name="${params.filename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${params.filename}"`,
    '',
    wrapBase64(params.pdfBuffer.toString('base64')),
    '',
    `--${boundary}--`,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function sendPdfViaGmailApi(
  gmailAccessToken: string,
  snapshot: ReportSnapshot,
  recipients: string[],
  pdfBuffer: Buffer
): Promise<{ status: number; ok: boolean; error?: string }> {
  const safePeriod = snapshot.periodLabel.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-') || 'rapport';
  const raw = buildRawGmailMimeMessage({
    to: recipients,
    subject: `[Gestion et suivi des commerciaux] Rapport — ${snapshot.periodLabel}`,
    text: `Bonjour,\n\nVeuillez trouver ci-joint le rapport détaillé des performances commerciales (en FCFA) pour la période : ${snapshot.periodLabel}.\n\nCordialement,\nGestion et suivi des commerciaux`,
    filename: `Suivi-Commerciaux-Rapport-${safePeriod}.pdf`,
    pdfBuffer,
  });

  const gmailRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${gmailAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (!gmailRes.ok) {
    const errText = await gmailRes.text().catch(() => '');
    return { status: gmailRes.status, ok: false, error: errText || `HTTP ${gmailRes.status}` };
  }
  return { status: gmailRes.status, ok: true };
}

async function dispatchWeeklyEmail(snapshot: ReportSnapshot, recipients: string[]) {
  const pdfBuffer = buildExecutivePdfBuffer(snapshot);
  const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const smtpFrom = process.env.SMTP_FROM || smtpUser || 'rapports@suivi-commerciaux.local';

  if (!smtpHost || !smtpUser || !smtpPass || recipients.length === 0) {
    return {
      sent: false,
      smtpConfigured: Boolean(smtpHost && smtpUser && smtpPass),
      pdfBuffer,
    };
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPass },
  });

  await transporter.sendMail({
    from: smtpFrom,
    to: recipients.join(', '),
    subject: `[Gestion et suivi des commerciaux] Rapport — ${snapshot.periodLabel}`,
    text: `Bonjour,\n\nVeuillez trouver ci-joint le rapport détaillé des performances commerciales (en FCFA) pour la période : ${snapshot.periodLabel}.\n\nCordialement,\nGestion et suivi des commerciaux`,
    attachments: [
      {
        filename: `Suivi-Commerciaux-Rapport-${snapshot.periodLabel.replace(/\s+/g, '-')}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  });

  return {
    sent: true,
    smtpConfigured: true,
    pdfBuffer,
  };
}

cron.schedule('0 18 * * 5', async () => {
  if (!scheduledWeeklyConfig.enabled) return;
  if (scheduledWeeklyConfig.recipientEmails.length === 0) return;
  try {
    const dataset = await buildAllCommercialsPeriodDataset('semaine');
    const snapshot: ReportSnapshot = scheduledWeeklyConfig.latestSnapshot || {
      periodType: 'semaine',
      periodLabel: dataset.periodLabel,
      generatedByName: 'Envoi Automatique',
      reps: dataset.reps,
      weeklySeries: dataset.weeklySeries,
      stageBreakdown: dataset.stageBreakdown,
      recentFieldNotes: dataset.recentFieldNotes,
    };
    await dispatchWeeklyEmail(snapshot, scheduledWeeklyConfig.recipientEmails);
  } catch (err) {
    console.error('Automated Friday report dispatch error:', err);
  }
});

async function startServer() {
  try {
    await initDatabase();
  } catch (err) {
    console.error('Database initialization error:', err);
  }

  const app = express();
  app.set('trust proxy', 1);

  // CORS support for deployments where frontend (e.g. Hostinger) and Node API live on separate origins
  const allowedOrigins = (process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (allowedOrigins.length > 0) {
    app.use((req, res, next) => {
      const origin = (req.headers.origin || '').replace(/\/+$/, '');
      if (origin && allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization,Content-Type,X-Gmail-Access-Token'
        );
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  app.use(express.json({ limit: '3mb' }));

  const server = http.createServer(app);

  // Real-time WebSocket Server
  interface WsClientMeta {
    uid: string;
    displayName: string;
    role: 'admin' | 'commercial';
  }
  const wss = new WebSocketServer({ noServer: true });
  const wsClients = new Map<WebSocket, WsClientMeta>();

  function broadcastPresence() {
    const activeUsers = Array.from(wsClients.values()).map((c) => ({
      uid: c.uid,
      displayName: c.displayName,
      role: c.role,
    }));
    const payload = JSON.stringify({ type: 'presence:update', activeUsers });
    for (const [sock] of wsClients) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(payload);
      }
    }
  }

  function broadcastRefresh(targetUid?: string) {
    const payload = JSON.stringify({ type: 'workspace:refresh' });
    for (const [sock, meta] of wsClients) {
      if (sock.readyState !== WebSocket.OPEN) continue;
      if (!targetUid || targetUid === 'all' || meta.role === 'admin' || meta.uid === targetUid) {
        sock.send(payload);
      }
    }
  }

  function broadcastPushAlert(
    recipientId: string,
    alert: { category: string; title: string; body: string; senderId: string; senderName: string }
  ) {
    const payload = JSON.stringify({
      type: 'push:alert',
      alert: { ...alert, recipientId },
    });
    for (const [sock, meta] of wsClients) {
      if (sock.readyState !== WebSocket.OPEN) continue;
      if (recipientId === 'all' || meta.uid === recipientId || meta.role === 'admin') {
        sock.send(payload);
      }
    }
  }

  // Android Digital Asset Links (Google Play Store / TWA)
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const packageName = (process.env.ANDROID_PACKAGE_NAME || '').trim();
    const fingerprints = (process.env.ANDROID_SHA256_FINGERPRINTS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (!packageName || fingerprints.length === 0) {
      res.setHeader('Content-Type', 'application/json');
      res.json([]);
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ]);
  });

  // Apple App Site Association (App Store / Universal Links)
  app.get('/.well-known/apple-app-site-association', (_req, res) => {
    const appleAppId = (process.env.APPLE_APP_ID || '').trim();
    res.setHeader('Content-Type', 'application/json');
    if (!appleAppId) {
      res.json({ applinks: { apps: [], details: [] } });
      return;
    }
    res.json({
      applinks: {
        apps: [],
        details: [
          {
            appID: appleAppId,
            paths: ['*'],
          },
        ],
      },
    });
  });

  // Health route
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const health = await checkDbHealth();
      res.json({
        status: health.connected && health.schemaReady ? 'ok' : 'degraded',
        dbEngine: getDbEngine(),
        dbConnected: health.connected,
        schemaReady: health.schemaReady,
        missingTables: health.missingTables,
        supabaseHost: health.host,
        appDomain: process.env.APP_URL || 'https://appcom.tajplast.com',
        emailProvider: 'gmail',
        smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
        smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Authentication Routes (Admin + Commercial Name/Password)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/auth/admin-status',
    asyncHandler(async (_req, res) => {
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      let claimed = undefined;
      let schemaReady = true;
      try {
        claimed = await getAdminAuthRow();
      } catch (err) {
        if (isMissingTableError(err) || (err instanceof Error && err.message.includes('Tables Supabase absentes'))) {
          schemaReady = false;
        } else {
          const health = await checkDbHealth();
          schemaReady = health.schemaReady;
        }
      }
      const expectedLogin = process.env.ADMIN_LOGIN?.trim() || claimed?.login || 'Admin';
      res.json({
        envConfigured: Boolean(envPasscode),
        initialized: Boolean(envPasscode || claimed),
        schemaReady,
        supabaseHost: getSupabaseHost(),
        expectedLogin,
      });
    })
  );

  // First-run one-time admin password claim route (locks automatically once claimed or when ADMIN_PASSCODE is set)
  app.post(
    '/api/auth/admin-bootstrap',
    asyncHandler(async (req, res) => {
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      const existingClaim = await getAdminAuthRow();
      if (envPasscode || existingClaim) {
        res.status(409).json({
          error: 'L’accès administrateur est déjà configuré. Utilisez le formulaire de connexion.',
        });
        return;
      }

      const login = clampStr(req.body?.login || 'Admin', 60);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!login || password.length < 6 || password.length > 128) {
        res.status(400).json({
          error: 'Le login et un mot de passe d’au moins 6 caractères sont requis.',
        });
        return;
      }

      const { hash, salt } = hashPassword(password);
      try {
        await insertAdminAuthRow({
          id: 1,
          login,
          password_hash: hash,
          salt,
          claimed_at: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof Error && err.message.includes('Tables Supabase absentes')) {
          res.status(503).json({ error: err.message });
          return;
        }
        res.status(409).json({ error: 'Accès administrateur déjà initialisé.' });
        return;
      }

      const profile = await getAdminProfile();
      profile.displayName = login;
      const token = signSessionToken({
        uid: 'admin_root',
        role: 'admin',
        displayName: login,
        email: profile.email,
      });
      res.json({ token, profile });
    })
  );

  app.post(
    '/api/auth/admin-login',
    asyncHandler(async (req, res) => {
      const login = clampStr(req.body?.login, 60);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!login || !password) {
        res.status(400).json({ error: 'Login et mot de passe requis.' });
        return;
      }

      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      const envLogin = process.env.ADMIN_LOGIN?.trim() || 'Admin';

      // 1. Check env-configured root admin
      if (envPasscode && login.toLowerCase() === envLogin.toLowerCase()) {
        const a = Buffer.from(password);
        const b = Buffer.from(envPasscode);
        const passOk = a.length === b.length && crypto.timingSafeEqual(a, b);
        if (!passOk) {
          res.status(401).json({ error: 'Identifiant ou mot de passe administrateur invalide.' });
          return;
        }
        const profile = await getAdminProfile();
        const token = signSessionToken({
          uid: 'admin_root',
          role: 'admin',
          displayName: envLogin,
          email: profile.email,
        });
        res.json({ token, profile });
        return;
      }

      // 2. Check claimed root admin row in Supabase admin_auth
      const claimed = !envPasscode ? await getAdminAuthRow() : undefined;
      if (claimed && login.toLowerCase() === claimed.login.toLowerCase()) {
        const passOk = verifyPassword(password, claimed.password_hash, claimed.salt);
        if (!passOk) {
          res.status(401).json({ error: 'Identifiant ou mot de passe administrateur invalide.' });
          return;
        }
        const profile = await getAdminProfile();
        profile.displayName = claimed.login;
        const token = signSessionToken({
          uid: 'admin_root',
          role: 'admin',
          displayName: claimed.login,
          email: profile.email,
        });
        res.json({ token, profile });
        return;
      }

      // 3. Check secondary admin accounts in Supabase admin_accounts
      const sb = getSupabase();
      const { data: secondaryRows, error: secErr } = await sb
        .from('admin_accounts')
        .select('id, login, display_name, password_hash, salt, status, created_by, created_at, updated_at');
      if (!secErr && Array.isArray(secondaryRows)) {
        const match = (secondaryRows as AdminAccountRow[]).find(
          (r) => String(r.login || '').trim().toLowerCase() === login.toLowerCase()
        );
        if (match && match.password_hash && match.salt) {
          if (!verifyPassword(password, match.password_hash, match.salt)) {
            res.status(401).json({ error: 'Identifiant ou mot de passe administrateur invalide.' });
            return;
          }
          if (match.status === 'suspended') {
            res.status(403).json({
              error: 'Ce compte administrateur est suspendu.',
            });
            return;
          }
          const profile = await getSecondaryAdminProfile(match);
          const token = signSessionToken({
            uid: match.id,
            role: 'admin',
            displayName: match.display_name,
            email: profile.email,
          });
          res.json({ token, profile });
          return;
        }
      }

      if (!envPasscode && !claimed) {
        res.status(403).json({
          error: 'Veuillez d’abord initialiser le mot de passe administrateur.',
        });
        return;
      }

      res.status(401).json({ error: 'Identifiant ou mot de passe administrateur invalide.' });
    })
  );

  app.post(
    '/api/auth/commercial-login',
    asyncHandler(async (req, res) => {
      const rawIdentifier =
        typeof req.body?.identifier === 'string'
          ? req.body.identifier
          : typeof req.body?.name === 'string'
            ? req.body.name
            : typeof req.body?.email === 'string'
              ? req.body.email
              : '';
      const identifier = clampStr(rawIdentifier, 254).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!identifier || !password) {
        res.status(400).json({ error: 'Nom du commercial et mot de passe requis.' });
        return;
      }

      const sb = getSupabase();
      const { data: allRows, error: qErr } = await sb.from('commercial_accounts').select('*');
      if (qErr) throwSupabaseError('commercialLogin', qErr);
      const matches = ((allRows || []) as Array<CommercialAccountRow & { password_hash: string; salt: string }>).filter(
        (r) =>
          String(r.display_name || '').trim().toLowerCase() === identifier ||
          String(r.email || '').trim().toLowerCase() === identifier
      );

      if (matches.length === 0) {
        res.status(401).json({ error: 'Nom ou mot de passe commercial invalide.' });
        return;
      }
      if (matches.length > 1) {
        res.status(409).json({
          error: 'Plusieurs comptes portent ce nom. Contactez l’administrateur ou utilisez votre email.',
        });
        return;
      }

      const row = matches[0];
      if (!verifyPassword(password, row.password_hash, row.salt)) {
        res.status(401).json({ error: 'Nom ou mot de passe commercial invalide.' });
        return;
      }

      if (row.status === 'suspended') {
        res.status(403).json({
          error: 'Votre compte commercial est suspendu par l’administrateur.',
        });
        return;
      }

      const profile = await mapCommercialRowToProfile(row);
      const token = signSessionToken({
        uid: row.id,
        role: row.role,
        displayName: row.display_name,
        email: row.email,
      });
      res.json({ token, profile });
    })
  );

  // ---------------------------------------------------------------------------
  // Multi-Admin Account Management (direct activation)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/admin/admins',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const envLogin = process.env.ADMIN_LOGIN?.trim();
      const claimed = await getAdminAuthRow().catch(() => undefined);
      const rootLogin = envLogin || claimed?.login || 'Admin';

      const rootItem = {
        id: 'admin_root',
        login: rootLogin,
        displayName: rootLogin,
        status: 'active' as const,
        isRoot: true,
        createdBy: 'system',
        createdAt: claimed?.claimed_at || null,
      };

      const sb = getSupabase();
      const { data, error } = await sb
        .from('admin_accounts')
        .select('id, login, display_name, status, created_by, created_at, updated_at')
        .order('created_at', { ascending: false });

      if (error) {
        if (isMissingTableError(error)) {
          res.json({
            admins: [rootItem],
            tableReady: false,
          });
          return;
        }
        throwSupabaseError('listAdmins', error);
      }

      const secondary = ((data || []) as AdminAccountRow[]).map((r) => ({
        id: r.id,
        login: r.login,
        displayName: r.display_name,
        status: r.status === 'suspended' ? 'suspended' : 'active',
        isRoot: false,
        createdBy: r.created_by,
        createdAt: r.created_at,
      }));

      res.json({
        admins: [rootItem, ...secondary],
        tableReady: true,
      });
    })
  );

  app.post(
    '/api/admin/admins',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const login = clampStr(req.body?.login, 60);
      const displayName = clampStr(req.body?.displayName, 120);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!login || !displayName) {
        res.status(400).json({ error: 'Le login administrateur et le nom complet sont requis.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({
          error: 'Le mot de passe doit contenir au moins 6 caractères.',
        });
        return;
      }

      const envLogin = process.env.ADMIN_LOGIN?.trim();
      const claimed = await getAdminAuthRow().catch(() => undefined);
      const rootLogin = (envLogin || claimed?.login || 'Admin').toLowerCase();
      if (login.toLowerCase() === rootLogin) {
        res.status(409).json({
          error: 'Ce login est déjà utilisé par le compte administrateur principal.',
        });
        return;
      }

      const sb = getSupabase();
      const { data: existingList, error: listErr } = await sb
        .from('admin_accounts')
        .select('id, login');
      if (listErr) throwSupabaseError('createAdmin.check', listErr);

      const dup = (existingList || []).some(
        (r) => String(r.login || '').trim().toLowerCase() === login.toLowerCase()
      );
      if (dup) {
        res.status(409).json({ error: 'Un compte administrateur existe déjà avec ce login.' });
        return;
      }

      const id = makeId('adm');
      const { hash, salt } = hashPassword(password);
      const now = new Date().toISOString();

      const { error: insErr } = await sb.from('admin_accounts').insert({
        id,
        login,
        display_name: displayName,
        password_hash: hash,
        salt,
        status: 'active',
        created_by: req.authUser!.uid,
        created_at: now,
        updated_at: now,
      });
      if (insErr) throwSupabaseError('createAdmin.insert', insErr);

      broadcastRefresh('all');
      res.status(201).json({
        id,
        status: 'active',
        message: `Compte administrateur "${displayName}" créé et actif immédiatement.`,
      });
    })
  );

  app.patch(
    '/api/admin/admins/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = clampStr(req.params.id, 128);
      if (id === 'admin_root') {
        res.status(403).json({
          error: 'Le compte administrateur principal ne peut pas être modifié ici.',
        });
        return;
      }

      const sb = getSupabase();
      const { data: existing, error: fetchErr } = await sb
        .from('admin_accounts')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('updateAdmin.get', fetchErr);
      if (!existing) {
        res.status(404).json({ error: 'Compte administrateur introuvable.' });
        return;
      }

      let status: 'active' | 'suspended' = existing.status === 'suspended' ? 'suspended' : 'active';
      if (req.body?.status === 'suspended' || req.body?.status === 'active') {
        status = req.body.status;
      }

      const displayName =
        typeof req.body?.displayName === 'string' && req.body.displayName.trim()
          ? clampStr(req.body.displayName, 120)
          : String(existing.display_name);

      let passwordHash = String(existing.password_hash || '');
      let salt = String(existing.salt || '');
      let passwordUpdated = false;
      if (req.body?.newPassword !== undefined && req.body?.newPassword !== '') {
        if (
          typeof req.body.newPassword !== 'string' ||
          req.body.newPassword.length < 6 ||
          req.body.newPassword.length > 128
        ) {
          res.status(400).json({
            error: 'Le nouveau mot de passe doit contenir entre 6 et 128 caractères.',
          });
          return;
        }
        const next = hashPassword(req.body.newPassword);
        passwordHash = next.hash;
        salt = next.salt;
        passwordUpdated = true;
      }

      const { error: updErr } = await sb
        .from('admin_accounts')
        .update({
          display_name: displayName,
          status,
          password_hash: passwordHash,
          salt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (updErr) throwSupabaseError('updateAdmin.update', updErr);

      broadcastRefresh('all');
      res.json({ updated: true, passwordUpdated });
    })
  );

  app.delete(
    '/api/admin/admins/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      if (id === 'admin_root') {
        res.status(403).json({
          error: 'Le compte administrateur principal ne peut pas être supprimé.',
        });
        return;
      }
      if (id === req.authUser!.uid) {
        res.status(400).json({
          error: 'Vous ne pouvez pas supprimer votre propre session administrateur active.',
        });
        return;
      }
      const sb = getSupabase();
      const { error } = await sb.from('admin_accounts').delete().eq('id', id);
      if (error) throwSupabaseError('deleteAdmin', error);
      broadcastRefresh('all');
      res.json({ deleted: true });
    })
  );

  // ---------------------------------------------------------------------------
  // Admin Commercial Account Provisioning & Management
  // ---------------------------------------------------------------------------
  app.get(
    '/api/admin/commercials',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      res.json({ commercials: await listAllCommercials(true) });
    })
  );

  app.post(
    '/api/admin/commercials',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const displayName = clampStr(req.body?.displayName, 120);
      const rawEmail = clampStr(req.body?.email, 254).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const phone = clampStr(req.body?.phone, 40);
      const region = clampStr(req.body?.region, 100) || 'Zone Nationale';
      const monthlyQuota = clampInt(req.body?.monthlyQuota ?? 5000000, 0);

      if (!displayName) {
        res.status(400).json({ error: 'Le nom du commercial est requis.' });
        return;
      }
      if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        res.status(400).json({ error: 'L’adresse email saisie est invalide.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({
          error: 'Le mot de passe du commercial doit contenir au moins 6 caractères.',
        });
        return;
      }

      const sb = getSupabase();
      const { data: existingList, error: listErr } = await sb
        .from('commercial_accounts')
        .select('id, display_name, email');
      if (listErr) throwSupabaseError('createCommercial.check', listErr);

      const nameExists = (existingList || []).some(
        (r) => String(r.display_name || '').trim().toLowerCase() === displayName.toLowerCase()
      );
      if (nameExists) {
        res.status(409).json({
          error: 'Un compte commercial existe déjà avec ce nom. Choisissez un nom unique.',
        });
        return;
      }

      const slug =
        displayName
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '')
          .slice(0, 40) || 'commercial';
      const email = rawEmail || `${slug}.${crypto.randomBytes(3).toString('hex')}@tajplast.local`;

      const exists = (existingList || []).some(
        (r) => String(r.email || '').trim().toLowerCase() === email
      );
      if (exists) {
        res.status(409).json({ error: 'Un compte commercial existe déjà avec cet email.' });
        return;
      }

      const id = makeId('com');
      const { hash, salt } = hashPassword(password);
      const now = new Date().toISOString();

      const { data: created, error: insErr } = await sb
        .from('commercial_accounts')
        .insert({
          id,
          email,
          display_name: displayName,
          password_hash: hash,
          salt,
          phone,
          region,
          monthly_quota: monthlyQuota,
          role: 'commercial',
          status: 'active',
          created_by: req.authUser!.uid,
          created_at: now,
          updated_at: now,
        })
        .select(
          'id, email, display_name, phone, region, monthly_quota, role, status, created_by, created_at, updated_at'
        )
        .single();
      if (insErr) throwSupabaseError('createCommercial.insert', insErr);

      broadcastRefresh('all');
      res.status(201).json({
        commercial: created ? await mapCommercialRowToProfile(created as CommercialAccountRow) : null,
      });
    })
  );

  app.patch(
    '/api/admin/commercials/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: existing, error: fetchErr } = await sb
        .from('commercial_accounts')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('updateCommercial.get', fetchErr);
      if (!existing) {
        res.status(404).json({ error: 'Compte commercial introuvable.' });
        return;
      }

      const status =
        req.body?.status === 'suspended' || req.body?.status === 'pending' || req.body?.status === 'active'
          ? req.body.status
          : existing.status;
      const role =
        req.body?.role === 'admin' || req.body?.role === 'commercial' ? req.body.role : existing.role;
      const monthlyQuota =
        req.body?.monthlyQuota !== undefined
          ? clampInt(req.body.monthlyQuota, 0)
          : Number(existing.monthly_quota);
      const region =
        typeof req.body?.region === 'string' ? clampStr(req.body.region, 100) : existing.region;
      const displayName =
        typeof req.body?.displayName === 'string' && req.body.displayName.trim()
          ? clampStr(req.body.displayName, 120)
          : existing.display_name;

      if (displayName.toLowerCase() !== String(existing.display_name || '').trim().toLowerCase()) {
        const { data: others, error: dupErr } = await sb
          .from('commercial_accounts')
          .select('id, display_name')
          .neq('id', id);
        if (dupErr) throwSupabaseError('updateCommercial.dupCheck', dupErr);
        const dup = (others || []).some(
          (r) => String(r.display_name || '').trim().toLowerCase() === displayName.toLowerCase()
        );
        if (dup) {
          res.status(409).json({ error: 'Un autre compte commercial utilise déjà ce nom.' });
          return;
        }
      }

      let passwordHash = existing.password_hash;
      let salt = existing.salt;
      let passwordUpdated = false;
      if (req.body?.newPassword !== undefined && req.body?.newPassword !== '') {
        if (
          typeof req.body.newPassword !== 'string' ||
          req.body.newPassword.length < 6 ||
          req.body.newPassword.length > 128
        ) {
          res.status(400).json({
            error: 'Le nouveau mot de passe doit contenir entre 6 et 128 caractères.',
          });
          return;
        }
        const next = hashPassword(req.body.newPassword);
        passwordHash = next.hash;
        salt = next.salt;
        passwordUpdated = true;
      }

      const now = new Date().toISOString();
      const { error: updErr } = await sb
        .from('commercial_accounts')
        .update({
          display_name: displayName,
          region,
          monthly_quota: monthlyQuota,
          role,
          status,
          password_hash: passwordHash,
          salt,
          updated_at: now,
        })
        .eq('id', id);
      if (updErr) throwSupabaseError('updateCommercial.update', updErr);

      broadcastRefresh('all');
      res.json({ updated: true, passwordUpdated });
    })
  );

  app.delete(
    '/api/admin/commercials/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { error } = await sb.from('commercial_accounts').delete().eq('id', id);
      if (error) throwSupabaseError('deleteCommercial', error);
      broadcastRefresh('all');
      res.json({ deleted: true });
    })
  );

  // ---------------------------------------------------------------------------
  // Workspace Synchronization & CRUD Routes (Scoped by Role & Ownership)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/workspace/sync',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const isAdmin = user.role === 'admin';
      const sb = getSupabase();

      const profile =
        user.uid === 'admin_root'
          ? await getAdminProfile()
          : user.uid.startsWith('adm_')
            ? await (async () => {
                const { data: adm, error } = await sb
                  .from('admin_accounts')
                  .select('id, login, display_name, status, created_by, created_at, updated_at')
                  .eq('id', user.uid)
                  .maybeSingle();
                if (error) throwSupabaseError('sync.adminProfile', error);
                return adm
                  ? getSecondaryAdminProfile(adm as AdminAccountRow)
                  : getAdminProfile();
              })()
            : await (async () => {
                const { data: r, error } = await sb
                  .from('commercial_accounts')
                  .select(
                    'id, email, display_name, phone, region, monthly_quota, role, status, created_by, created_at, updated_at'
                  )
                  .eq('id', user.uid)
                  .maybeSingle();
                if (error) throwSupabaseError('sync.profile', error);
                return r ? mapCommercialRowToProfile(r as CommercialAccountRow) : getAdminProfile();
              })();

      const [commercials, adminEntry] = await Promise.all([
        listAllCommercials(isAdmin),
        getAdminProfile(),
      ]);
      const users = [adminEntry, ...commercials];

      const clientsQ = isAdmin
        ? sb.from('clients').select('*').order('updated_at', { ascending: false })
        : sb.from('clients').select('*').eq('owner_id', user.uid).order('updated_at', { ascending: false });
      const ordersQ = isAdmin
        ? sb.from('client_orders').select('*').order('updated_at', { ascending: false })
        : sb.from('client_orders').select('*').eq('owner_id', user.uid).order('updated_at', { ascending: false });
      const prospectingsQ = isAdmin
        ? sb.from('prospectings').select('*').order('updated_at', { ascending: false })
        : sb.from('prospectings').select('*').eq('owner_id', user.uid).order('updated_at', { ascending: false });
      const purchasesQ = isAdmin
        ? sb.from('direct_purchases').select('*').order('updated_at', { ascending: false })
        : sb.from('direct_purchases').select('*').eq('owner_id', user.uid).order('updated_at', { ascending: false });
      const reportsQ = isAdmin
        ? sb.from('field_reports').select('*').order('created_at', { ascending: false })
        : sb.from('field_reports').select('*').eq('owner_id', user.uid).order('created_at', { ascending: false });
      const tasksQ = isAdmin
        ? sb.from('tasks').select('*').order('due_date', { ascending: true })
        : sb.from('tasks').select('*').eq('owner_id', user.uid).order('due_date', { ascending: true });
      const messagesQ = isAdmin
        ? sb.from('chat_messages').select('*').order('created_at', { ascending: true })
        : sb
            .from('chat_messages')
            .select('*')
            .or(`recipient_id.eq.all,recipient_id.eq.${user.uid},sender_id.eq.${user.uid}`)
            .order('created_at', { ascending: true });
      const notificationsQ = sb
        .from('notifications')
        .select('*')
        .or(`recipient_id.eq.${user.uid},recipient_id.eq.all`)
        .order('created_at', { ascending: false })
        .limit(80);
      const weeklyQ = isAdmin
        ? sb.from('weekly_reports').select('*').order('created_at', { ascending: false }).limit(30)
        : Promise.resolve({ data: [], error: null });

      const [
        clientsRes,
        ordersRes,
        prospectingsRes,
        purchasesRes,
        reportsRes,
        tasksRes,
        messagesRes,
        notificationsRes,
        weeklyRes,
        scheduleConfig,
      ] = await Promise.all([
        clientsQ,
        ordersQ,
        prospectingsQ,
        purchasesQ,
        reportsQ,
        tasksQ,
        messagesQ,
        notificationsQ,
        weeklyQ,
        isAdmin ? getWeeklySchedule() : Promise.resolve(null),
      ]);

      if (clientsRes.error) throwSupabaseError('sync.clients', clientsRes.error);
      if (ordersRes.error) throwSupabaseError('sync.orders', ordersRes.error);
      if (prospectingsRes.error) throwSupabaseError('sync.prospectings', prospectingsRes.error);
      if (purchasesRes.error) throwSupabaseError('sync.purchases', purchasesRes.error);
      if (reportsRes.error) throwSupabaseError('sync.reports', reportsRes.error);
      if (tasksRes.error) throwSupabaseError('sync.tasks', tasksRes.error);
      if (messagesRes.error) throwSupabaseError('sync.messages', messagesRes.error);
      if (notificationsRes.error) throwSupabaseError('sync.notifications', notificationsRes.error);
      if (weeklyRes.error) throwSupabaseError('sync.weeklyReports', weeklyRes.error);

      const rawClients = (clientsRes.data || []) as Record<string, unknown>[];
      const rawOrders = (ordersRes.data || []) as Record<string, unknown>[];
      const rawProspectings = (prospectingsRes.data || []) as Record<string, unknown>[];
      const rawPurchases = (purchasesRes.data || []) as Record<string, unknown>[];
      const rawReports = (reportsRes.data || []) as Record<string, unknown>[];
      const rawTasks = (tasksRes.data || []) as Record<string, unknown>[];
      const rawMessages = (messagesRes.data || []) as Record<string, unknown>[];
      const rawNotifications = (notificationsRes.data || []) as Record<string, unknown>[];
      const rawWeeklyReports = (weeklyRes.data || []) as Record<string, unknown>[];

      const clients = rawClients.map((r) => ({
        id: r.id,
        clientCode: r.client_code || '',
        companyName: r.company_name,
        contactName: r.contact_name,
        contactEmail: r.contact_email,
        contactPhone: r.contact_phone,
        sector: r.sector,
        city: r.city,
        address: r.address,
        status: r.status,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const clientOrders = rawOrders.map((r) => ({
        id: r.id,
        clientId: r.client_id,
        clientName: r.client_name,
        orderReference: r.order_reference,
        articlesSummary: r.articles_summary,
        totalAmount: Number(r.total_amount),
        orderDate: r.order_date,
        payments: JSON.parse(String(r.payments_json || '[]')),
        paidAmount: Number(r.paid_amount),
        remainingAmount: Number(r.remaining_amount),
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const prospectings = rawProspectings.map((r) => ({
        id: r.id,
        companyName: r.company_name,
        contactName: r.contact_name,
        contactPhone: r.contact_phone,
        contactEmail: r.contact_email,
        prospectingDate: r.prospecting_date,
        prospectingTime: r.prospecting_time,
        prospectingLocation: r.prospecting_location,
        requestedItems: r.requested_items,
        estimatedAmount: Number(r.estimated_amount || 0),
        status: r.status,
        notes: r.notes,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const directPurchases = rawPurchases.map((r) => ({
        id: r.id,
        clientName: r.client_name,
        clientContact: r.client_contact,
        articleName: r.article_name,
        amount: Number(r.amount),
        orderDate: r.order_date,
        deliveryDate: r.delivery_date,
        deliveryStatus: r.delivery_status,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const fieldReports = rawReports.map((r) => ({
        id: r.id,
        opportunityId: r.opportunity_id || undefined,
        clientName: r.client_name,
        companyName: r.company_name,
        visitType: r.visit_type,
        location: r.location,
        summary: r.summary,
        nextAction: r.next_action,
        sentiment: r.sentiment,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const tasks = rawTasks.map((r) => ({
        id: r.id,
        title: r.title,
        clientName: r.client_name,
        dueDate: r.due_date,
        dueTime: r.due_time,
        location: r.location,
        type: r.type,
        priority: r.priority,
        status: r.status,
        reminderNotified: Boolean(r.reminder_notified),
        ownerId: r.owner_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const messages = rawMessages.map((r) => ({
        id: r.id,
        channelId: r.channel_id,
        recipientId: r.recipient_id,
        senderId: r.sender_id,
        senderName: r.sender_name,
        senderRole: r.sender_role,
        content: r.content,
        createdAt: r.created_at,
      }));

      const notifications = rawNotifications.map((r) => ({
        id: r.id,
        recipientId: r.recipient_id,
        senderId: r.sender_id,
        senderName: r.sender_name,
        category: r.category,
        title: r.title,
        body: r.body,
        isRead: Boolean(r.is_read),
        createdAt: r.created_at,
      }));

      const weeklyReports = rawWeeklyReports.map((r) => ({
        id: r.id,
        title: r.title,
        periodType: r.period_type || 'semaine',
        periodLabel: r.period_label,
        summaryMarkdown: r.summary_markdown,
        totalRevenue: Number(r.total_revenue),
        totalOpportunities: Number(r.total_opportunities),
        activeRepsCount: Number(r.active_reps_count),
        dispatchStatus: r.dispatch_status,
        recipientEmails: JSON.parse(String(r.recipient_emails_json || '[]')),
        generatedBy: r.generated_by,
        createdAt: r.created_at,
      }));

      res.json({
        profile,
        users,
        commercials,
        clients,
        clientOrders,
        prospectings,
        directPurchases,
        fieldReports,
        tasks,
        messages,
        notifications,
        weeklyReports,
        scheduleConfig,
      });
    })
  );

  // Profile dashboard layout
  app.patch(
    '/api/profile/layout',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const layout = Array.isArray(req.body?.dashboardLayout)
        ? req.body.dashboardLayout.filter((w: unknown) => typeof w === 'string').slice(0, 12)
        : [];
      if (layout.length === 0) {
        res.status(400).json({ error: 'Disposition invalide.' });
        return;
      }
      await setDashboardLayout(req.authUser!.uid, layout);
      broadcastRefresh(req.authUser!.uid);
      res.json({ updated: true });
    })
  );

  // Clients CRUD
  app.post(
    '/api/clients',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const clientCode = clampStr(req.body?.clientCode, 60);
      const companyName = clampStr(req.body?.companyName, 160);
      const contactName = clampStr(req.body?.contactName, 120);
      if (!companyName || !contactName) {
        res.status(400).json({ error: 'Entreprise et contact requis.' });
        return;
      }
      const id = makeId('cli');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error } = await sb.from('clients').insert({
        id,
        client_code: clientCode,
        company_name: companyName,
        contact_name: contactName,
        contact_email: clampStr(req.body?.contactEmail, 254),
        contact_phone: clampStr(req.body?.contactPhone, 40),
        sector: clampStr(req.body?.sector, 100),
        city: clampStr(req.body?.city, 100),
        address: clampStr(req.body?.address, 240),
        status: 'active',
        owner_id: req.authUser!.uid,
        owner_name: clampStr(req.authUser!.displayName, 120),
        created_at: now,
        updated_at: now,
      });
      if (error) throwSupabaseError('createClient', error);
      broadcastRefresh(req.authUser!.uid);
      res.status(201).json({ id, clientCode });
    })
  );

  // Batch Excel import for clients (validated, deduplicated per owner)
  app.post(
    '/api/clients/import',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const rawList = req.body?.clients;
      if (!Array.isArray(rawList) || rawList.length === 0) {
        res.status(400).json({ error: 'Aucun client à importer.' });
        return;
      }
      if (rawList.length > 1000) {
        res.status(400).json({
          error: 'Import limité à 1 000 clients par fichier. Découpez votre fichier Excel.',
        });
        return;
      }

      const ownerId = req.authUser!.uid;
      const ownerName = clampStr(req.authUser!.displayName, 120);
      const sb = getSupabase();
      const { data: existingRows, error: exErr } = await sb
        .from('clients')
        .select('client_code, company_name, contact_name')
        .eq('owner_id', ownerId);
      if (exErr) throwSupabaseError('importClients.existing', exErr);

      const seenCodes = new Set(
        (existingRows || [])
          .map((r) => String(r.client_code || '').trim().toLowerCase())
          .filter(Boolean)
      );
      const seenKeys = new Set(
        (existingRows || []).map(
          (r) =>
            `${String(r.company_name || '').trim().toLowerCase()}||${String(r.contact_name || '').trim().toLowerCase()}`
        )
      );

      const now = new Date().toISOString();
      const toInsert: Record<string, unknown>[] = [];
      let skippedDuplicates = 0;
      let invalidCount = 0;

      for (const raw of rawList) {
        if (!raw || typeof raw !== 'object') {
          invalidCount += 1;
          continue;
        }
        const row = raw as Record<string, unknown>;
        const companyName = clampStr(row.companyName, 160);
        const rawContact = clampStr(row.contactName, 120);
        const contactName = rawContact || companyName;
        const clientCode = clampStr(row.clientCode, 60);

        if (!companyName) {
          invalidCount += 1;
          continue;
        }

        const normCode = clientCode.toLowerCase();
        const pairKey = `${companyName.toLowerCase()}||${contactName.toLowerCase()}`;
        if ((normCode && seenCodes.has(normCode)) || seenKeys.has(pairKey)) {
          skippedDuplicates += 1;
          continue;
        }

        toInsert.push({
          id: makeId('cli'),
          client_code: clientCode,
          company_name: companyName,
          contact_name: contactName,
          contact_email: clampStr(row.contactEmail, 254),
          contact_phone: clampStr(row.contactPhone, 40),
          sector: clampStr(row.sector, 100),
          city: clampStr(row.city, 100),
          address: clampStr(row.address, 240),
          status: 'active',
          owner_id: ownerId,
          owner_name: ownerName,
          created_at: now,
          updated_at: now,
        });
        if (normCode) seenCodes.add(normCode);
        seenKeys.add(pairKey);
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await sb.from('clients').insert(toInsert);
        if (insErr) throwSupabaseError('importClients.insert', insErr);
        broadcastRefresh(ownerId);
      }

      res.status(201).json({ importedCount: toInsert.length, skippedDuplicates, invalidCount });
    })
  );

  // Client Orders & Payments CRUD
  app.post(
    '/api/client-orders',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const clientId = clampStr(req.body?.clientId, 128);
      const articlesSummary = clampStr(req.body?.articlesSummary, 500);
      const totalAmount = clampInt(req.body?.totalAmount, 1);
      const orderDate = clampStr(req.body?.orderDate, 20) || new Date().toISOString().slice(0, 10);
      const orderReference = clampStr(req.body?.orderReference, 80) || `CMD-${Date.now()}`;

      const sb = getSupabase();
      const { data: clientRow, error: cliErr } = await sb
        .from('clients')
        .select('id, company_name, owner_id')
        .eq('id', clientId)
        .maybeSingle();
      if (cliErr) throwSupabaseError('createOrder.client', cliErr);
      if (!clientRow) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && clientRow.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé pour ce client.' });
        return;
      }
      if (!articlesSummary || totalAmount <= 0) {
        res.status(400).json({ error: 'Détails et montant total valide requis.' });
        return;
      }

      const initialPayment = clampInt(req.body?.initialPayment, 0, totalAmount);
      const initialPaymentDate = clampStr(req.body?.initialPaymentDate, 20) || orderDate;
      const initialPaymentNote = clampStr(req.body?.initialPaymentNote, 200);

      const payments =
        initialPayment > 0
          ? [
              {
                amount: initialPayment,
                date: initialPaymentDate,
                ...(initialPaymentNote ? { note: initialPaymentNote } : {}),
              },
            ]
          : [];
      const remainingAmount = Math.max(0, totalAmount - initialPayment);
      const id = makeId('cmd');
      const now = new Date().toISOString();

      const { error: insErr } = await sb.from('client_orders').insert({
        id,
        client_id: clientRow.id,
        client_name: clientRow.company_name,
        order_reference: orderReference,
        articles_summary: articlesSummary,
        total_amount: totalAmount,
        order_date: orderDate,
        payments_json: JSON.stringify(payments),
        paid_amount: initialPayment,
        remaining_amount: remainingAmount,
        owner_id: req.authUser!.uid,
        owner_name: clampStr(req.authUser!.displayName, 120),
        created_at: now,
        updated_at: now,
      });
      if (insErr) throwSupabaseError('createOrder.insert', insErr);

      broadcastRefresh(req.authUser!.uid);
      res.status(201).json({ id });
    })
  );

  app.post(
    '/api/client-orders/:id/payments',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('client_orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('addPayment.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Commande introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }

      const remaining = Number(row.remaining_amount || 0);
      const total = Number(row.total_amount || 0);
      const paid = Number(row.paid_amount || 0);
      const added = clampInt(req.body?.amount, 1, remaining);
      if (added <= 0 || remaining <= 0) {
        res.status(400).json({ error: 'Montant de paiement invalide.' });
        return;
      }
      const date = clampStr(req.body?.date, 20) || new Date().toISOString().slice(0, 10);
      const note = clampStr(req.body?.note, 200);
      const payments = JSON.parse(String(row.payments_json || '[]')) as Array<Record<string, unknown>>;
      payments.push({ amount: added, date, ...(note ? { note } : {}) });

      const nextPaid = Math.min(total, paid + added);
      const nextRemaining = Math.max(0, total - nextPaid);
      const now = new Date().toISOString();

      const { error: updErr } = await sb
        .from('client_orders')
        .update({
          payments_json: JSON.stringify(payments.slice(0, 50)),
          paid_amount: nextPaid,
          remaining_amount: nextRemaining,
          updated_at: now,
        })
        .eq('id', id);
      if (updErr) throwSupabaseError('addPayment.update', updErr);

      broadcastRefresh(String(row.owner_id));
      res.json({ updated: true, paidAmount: nextPaid, remainingAmount: nextRemaining });
    })
  );

  app.delete(
    '/api/client-orders/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('client_orders')
        .select('owner_id')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('deleteOrder.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const { error: delErr } = await sb.from('client_orders').delete().eq('id', id);
      if (delErr) throwSupabaseError('deleteOrder.delete', delErr);
      broadcastRefresh(String(row.owner_id));
      res.json({ deleted: true });
    })
  );

  // Prospectings CRUD
  app.post(
    '/api/prospectings',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const companyName = clampStr(req.body?.companyName, 160);
      const contactName = clampStr(req.body?.contactName, 120);
      const contactPhone = clampStr(req.body?.contactPhone, 40);
      const prospectingDate = clampStr(req.body?.prospectingDate, 20);
      const prospectingTime = clampStr(req.body?.prospectingTime, 10);
      const prospectingLocation = clampStr(req.body?.prospectingLocation, 240);
      const requestedItems = clampStr(req.body?.requestedItems, 1000);

      if (
        !companyName ||
        !contactName ||
        !contactPhone ||
        !prospectingDate ||
        !prospectingTime ||
        !prospectingLocation ||
        !requestedItems
      ) {
        res.status(400).json({ error: 'Tous les champs obligatoires de prospection sont requis.' });
        return;
      }

      const id = makeId('prsp');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error: insErr } = await sb.from('prospectings').insert({
        id,
        company_name: companyName,
        contact_name: contactName,
        contact_phone: contactPhone,
        contact_email: clampStr(req.body?.contactEmail, 254),
        prospecting_date: prospectingDate,
        prospecting_time: prospectingTime,
        prospecting_location: prospectingLocation,
        requested_items: requestedItems,
        estimated_amount: clampInt(req.body?.estimatedAmount, 0),
        status: 'planifiee',
        notes: clampStr(req.body?.notes, 2000),
        owner_id: req.authUser!.uid,
        owner_name: clampStr(req.authUser!.displayName, 120),
        created_at: now,
        updated_at: now,
      });
      if (insErr) throwSupabaseError('createProspecting', insErr);

      if (req.body?.createReminder && prospectingDate) {
        const { error: taskErr } = await sb.from('tasks').insert({
          id: makeId('tsk'),
          title: clampStr(`Prospection : ${companyName} (${contactName})`, 200),
          client_name: contactName,
          due_date: prospectingDate,
          due_time: prospectingTime,
          location: prospectingLocation,
          type: 'rendez_vous',
          priority: 'haute',
          status: 'a_faire',
          reminder_notified: 0,
          owner_id: req.authUser!.uid,
          created_at: now,
          updated_at: now,
        });
        if (taskErr) throwSupabaseError('createProspecting.task', taskErr);
      }

      broadcastRefresh(req.authUser!.uid);
      res.status(201).json({ id });
    })
  );

  app.patch(
    '/api/prospectings/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('prospectings')
        .select('owner_id')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('updateProspecting.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const status = ['planifiee', 'effectuee', 'convertie', 'annulee'].includes(req.body?.status)
        ? req.body.status
        : 'planifiee';
      const { error: updErr } = await sb
        .from('prospectings')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (updErr) throwSupabaseError('updateProspecting.update', updErr);
      broadcastRefresh(String(row.owner_id));
      res.json({ updated: true });
    })
  );

  app.delete(
    '/api/prospectings/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('prospectings')
        .select('owner_id')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('deleteProspecting.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const { error: delErr } = await sb.from('prospectings').delete().eq('id', id);
      if (delErr) throwSupabaseError('deleteProspecting.delete', delErr);
      broadcastRefresh(String(row.owner_id));
      res.json({ deleted: true });
    })
  );

  // Direct Purchases CRUD
  app.post(
    '/api/direct-purchases',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const clientName = clampStr(req.body?.clientName, 120);
      const clientContact = clampStr(req.body?.clientContact, 120);
      const articleName = clampStr(req.body?.articleName, 200);
      const amount = clampInt(req.body?.amount, 1);
      const orderDate = clampStr(req.body?.orderDate, 20);
      const deliveryDate = clampStr(req.body?.deliveryDate, 20);
      const deliveryStatus = ['en_preparation', 'en_cours', 'livree'].includes(
        req.body?.deliveryStatus
      )
        ? req.body.deliveryStatus
        : 'en_preparation';

      if (!clientName || !clientContact || !articleName || amount <= 0 || !orderDate || !deliveryDate) {
        res.status(400).json({ error: 'Informations achat direct incomplètes.' });
        return;
      }

      const id = makeId('ach');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error: insErr } = await sb.from('direct_purchases').insert({
        id,
        client_name: clientName,
        client_contact: clientContact,
        article_name: articleName,
        amount,
        order_date: orderDate,
        delivery_date: deliveryDate,
        delivery_status: deliveryStatus,
        owner_id: req.authUser!.uid,
        owner_name: clampStr(req.authUser!.displayName, 120),
        created_at: now,
        updated_at: now,
      });
      if (insErr) throwSupabaseError('createPurchase', insErr);

      broadcastRefresh(req.authUser!.uid);
      res.status(201).json({ id });
    })
  );

  app.patch(
    '/api/direct-purchases/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('direct_purchases')
        .select('owner_id')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('updatePurchase.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const deliveryStatus = ['en_preparation', 'en_cours', 'livree'].includes(
        req.body?.deliveryStatus
      )
        ? req.body.deliveryStatus
        : 'en_preparation';
      const { error: updErr } = await sb
        .from('direct_purchases')
        .update({ delivery_status: deliveryStatus, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (updErr) throwSupabaseError('updatePurchase.update', updErr);
      broadcastRefresh(String(row.owner_id));
      res.json({ updated: true });
    })
  );

  app.delete(
    '/api/direct-purchases/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('direct_purchases')
        .select('owner_id')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('deletePurchase.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const { error: delErr } = await sb.from('direct_purchases').delete().eq('id', id);
      if (delErr) throwSupabaseError('deletePurchase.delete', delErr);
      broadcastRefresh(String(row.owner_id));
      res.json({ deleted: true });
    })
  );

  // Field Reports
  app.post(
    '/api/field-reports',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const clientName = clampStr(req.body?.clientName, 120);
      const companyName = clampStr(req.body?.companyName, 160);
      const summary = clampStr(req.body?.summary, 3000);
      const visitType = ['visite_terrain', 'appel', 'visioconference', 'salon'].includes(
        req.body?.visitType
      )
        ? req.body.visitType
        : 'visite_terrain';
      const sentiment = ['positif', 'neutre', 'risque'].includes(req.body?.sentiment)
        ? req.body.sentiment
        : 'positif';

      if (!clientName || !companyName || !summary) {
        res.status(400).json({ error: 'Entreprise, contact et résumé requis.' });
        return;
      }
      const id = makeId('rep');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error: insErr } = await sb.from('field_reports').insert({
        id,
        opportunity_id: '',
        client_name: clientName,
        company_name: companyName,
        visit_type: visitType,
        location: clampStr(req.body?.location || 'Sur site', 240),
        summary,
        next_action: clampStr(req.body?.nextAction, 400),
        sentiment,
        owner_id: req.authUser!.uid,
        owner_name: clampStr(req.authUser!.displayName, 120),
        created_at: now,
        updated_at: now,
      });
      if (insErr) throwSupabaseError('createReport', insErr);
      broadcastRefresh(req.authUser!.uid);
      res.status(201).json({ id });
    })
  );

  // Tasks & Reminders
  app.post(
    '/api/tasks',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const title = clampStr(req.body?.title, 200);
      const dueDate = clampStr(req.body?.dueDate, 20);
      if (!title || !dueDate) {
        res.status(400).json({ error: 'Objet et date requis.' });
        return;
      }
      const type = ['rendez_vous', 'relance', 'proposition', 'interne'].includes(req.body?.type)
        ? req.body.type
        : 'rendez_vous';
      const priority = ['normale', 'haute', 'urgente'].includes(req.body?.priority)
        ? req.body.priority
        : 'haute';
      const id = makeId('tsk');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error: insErr } = await sb.from('tasks').insert({
        id,
        title,
        client_name: clampStr(req.body?.clientName, 120),
        due_date: dueDate,
        due_time: clampStr(req.body?.dueTime, 10),
        location: clampStr(req.body?.location, 240),
        type,
        priority,
        status: 'a_faire',
        reminder_notified: 0,
        owner_id: req.authUser!.uid,
        created_at: now,
        updated_at: now,
      });
      if (insErr) throwSupabaseError('createTask', insErr);
      broadcastRefresh(req.authUser!.uid);
      res.status(201).json({ id });
    })
  );

  app.patch(
    '/api/tasks/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('tasks')
        .select('owner_id, status, reminder_notified')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('updateTask.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Tâche introuvable.' });
        return;
      }
      if (req.authUser!.role !== 'admin' && row.owner_id !== req.authUser!.uid) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const status = ['a_faire', 'en_cours', 'terminee'].includes(req.body?.status)
        ? req.body.status
        : row.status;
      const reminderNotified =
        typeof req.body?.reminderNotified === 'boolean'
          ? req.body.reminderNotified
            ? 1
            : 0
          : Number(row.reminder_notified || 0);

      const { error: updErr } = await sb
        .from('tasks')
        .update({ status, reminder_notified: reminderNotified, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (updErr) throwSupabaseError('updateTask.update', updErr);
      broadcastRefresh(String(row.owner_id));
      res.json({ updated: true });
    })
  );

  // Messaging & Notifications
  app.post(
    '/api/messages',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const channelId = clampStr(req.body?.channelId || 'general', 128);
      const recipientId = clampStr(req.body?.recipientId || 'all', 128);
      const content = clampStr(req.body?.content, 2000);
      if (!content) {
        res.status(400).json({ error: 'Message vide.' });
        return;
      }

      const id = clampStr(req.body?.id, 128) || makeId('msg');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error: msgErr } = await sb.from('chat_messages').insert({
        id,
        channel_id: channelId,
        recipient_id: recipientId,
        sender_id: req.authUser!.uid,
        sender_name: clampStr(req.authUser!.displayName, 120),
        sender_role: req.authUser!.role,
        content,
        created_at: now,
      });
      if (msgErr) throwSupabaseError('createMessage', msgErr);

      if (recipientId !== 'all') {
        await sb.from('notifications').insert({
          id: makeId('ntf'),
          recipient_id: recipientId,
          sender_id: req.authUser!.uid,
          sender_name: clampStr(req.authUser!.displayName, 120),
          category: 'nouveau_message',
          title: `Message de ${req.authUser!.displayName}`,
          body: clampStr(content, 600),
          is_read: 0,
          created_at: now,
        });
      }

      broadcastRefresh(recipientId);
      res.status(201).json({ id });
    })
  );

  app.post(
    '/api/notifications',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const rawRecipient = clampStr(req.body?.recipientId || req.authUser!.uid, 128);
      const recipientId = req.authUser!.role === 'admin' ? rawRecipient : req.authUser!.uid;
      const category = ['alerte_urgente', 'rappel_rdv', 'nouveau_message', 'objectif'].includes(
        req.body?.category
      )
        ? req.body.category
        : 'alerte_urgente';
      const title = clampStr(req.body?.title, 160);
      const body = clampStr(req.body?.body, 600);
      if (!title || !body) {
        res.status(400).json({ error: 'Titre et message requis.' });
        return;
      }
      const id = makeId('ntf');
      const now = new Date().toISOString();
      const sb = getSupabase();
      const { error: ntfErr } = await sb.from('notifications').insert({
        id,
        recipient_id: recipientId,
        sender_id: req.authUser!.uid,
        sender_name: clampStr(req.authUser!.displayName, 120),
        category,
        title,
        body,
        is_read: 0,
        created_at: now,
      });
      if (ntfErr) throwSupabaseError('createNotification', ntfErr);

      broadcastPushAlert(recipientId, {
        category,
        title,
        body,
        senderId: req.authUser!.uid,
        senderName: req.authUser!.displayName,
      });
      broadcastRefresh(recipientId);
      res.status(201).json({ id });
    })
  );

  app.patch(
    '/api/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const id = clampStr(req.params.id, 128);
      const sb = getSupabase();
      const { data: row, error: fetchErr } = await sb
        .from('notifications')
        .select('recipient_id')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) throwSupabaseError('readNotification.get', fetchErr);
      if (!row) {
        res.status(404).json({ error: 'Introuvable.' });
        return;
      }
      if (
        req.authUser!.role !== 'admin' &&
        row.recipient_id !== req.authUser!.uid &&
        row.recipient_id !== 'all'
      ) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }
      const { error: updErr } = await sb.from('notifications').update({ is_read: 1 }).eq('id', id);
      if (updErr) throwSupabaseError('readNotification.update', updErr);
      broadcastRefresh(req.authUser!.uid);
      res.json({ updated: true });
    })
  );

  app.put(
    '/api/admin/schedule',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const enabled = Boolean(req.body?.enabled);
      const dayOfWeek = ['vendredi', 'samedi', 'dimanche', 'lundi'].includes(req.body?.dayOfWeek)
        ? req.body.dayOfWeek
        : 'vendredi';
      const hour = clampStr(req.body?.hour || '18:00', 10);
      const recipientEmails = Array.isArray(req.body?.recipientEmails)
        ? req.body.recipientEmails
            .filter((e: unknown) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()))
            .slice(0, 20)
        : [];

      const cfg = {
        enabled,
        dayOfWeek,
        hour,
        recipientEmails,
        updatedBy: req.authUser!.uid,
        updatedAt: new Date().toISOString(),
      };
      await setWeeklySchedule(cfg);
      scheduledWeeklyConfig = {
        enabled,
        recipientEmails,
        latestSnapshot: scheduledWeeklyConfig.latestSnapshot,
      };
      broadcastRefresh('all');
      res.json({ synced: true, scheduleConfig: cfg });
    })
  );

  // ---------------------------------------------------------------------------
  // AI Agent (All Commercial Accounts + Weekly & Monthly Reports) & PDF / Email
  // ---------------------------------------------------------------------------
  app.post('/api/gemini/report', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const periodType: 'semaine' | 'mois' = req.body?.periodType === 'mois' ? 'mois' : 'semaine';
      const periodRef = typeof req.body?.periodRef === 'string' ? req.body.periodRef.trim() : undefined;
      const commercialUid =
        typeof req.body?.commercialUid === 'string' ? req.body.commercialUid.trim() : 'all';

      const clientSnapshot = req.body?.snapshot as
        | (ReportSnapshot & { startDate?: string; endDate?: string })
        | undefined;

      const dataset =
        clientSnapshot && Array.isArray(clientSnapshot.reps)
          ? {
              periodLabel: clampStr(clientSnapshot.periodLabel, 100) || 'Période sélectionnée',
              startDate: clampStr(clientSnapshot.startDate || '', 20),
              endDate: clampStr(clientSnapshot.endDate || '', 20),
              reps: clientSnapshot.reps,
              weeklySeries: Array.isArray(clientSnapshot.weeklySeries)
                ? clientSnapshot.weeklySeries
                : [],
              stageBreakdown: Array.isArray(clientSnapshot.stageBreakdown)
                ? clientSnapshot.stageBreakdown
                : [],
              recentFieldNotes: Array.isArray(clientSnapshot.recentFieldNotes)
                ? clientSnapshot.recentFieldNotes
                : [],
            }
          : await buildAllCommercialsPeriodDataset(periodType, periodRef, commercialUid);

      const prompt = `Tu es l'Agent IA Analytique de Direction de l'application "Gestion et suivi des commerciaux".
Tu as une visibilité complète sur TOUS les comptes des commerciaux et l'ensemble de leurs données (clients, commandes, paiements avec dates, restes à recouvrer, prospections, achats directs, comptes-rendus terrain et tâches).
Tous les montants financiers sont exprimés en Francs CFA (FCFA).

Type de rapport demandé : ${periodType === 'mois' ? 'RAPPORT MENSUEL' : 'RAPPORT HEBDOMADAIRE'}
Période analysée : ${dataset.periodLabel}${dataset.startDate && dataset.endDate ? ` (${dataset.startDate} au ${dataset.endDate})` : ''}
Nombre total de comptes commerciaux analysés : ${dataset.reps.length}

Données complètes extraites pour chaque commercial :
${JSON.stringify(
  {
    reps: dataset.reps,
    series: dataset.weeklySeries,
    breakdown: dataset.stageBreakdown,
    recentFieldNotes: dataset.recentFieldNotes,
  },
  null,
  2
)}

Rédige un rapport exécutif structuré en français (sans balises de code ni décorations markdown superflues) couvrant obligatoirement :
1. Synthèse Globale de la Période (${periodType === 'mois' ? 'bilan du mois' : 'bilan de la semaine'}) : CA réalisé, montants encaissés, restes à recouvrer, achats directs et volume de prospections en FCFA.
2. Analyse Détaillée par Commercial : passe en revue chaque compte commercial (réalisations vs objectif mensuel, commandes clients, paiements/impayés, achats directs, prospections réalisées et articles demandés).
3. Évolution & Signaux Terrain : faits marquants des comptes-rendus terrain, livraisons à surveiller et relances urgentes.
4. Plan d'Action Direction : 3 à 5 recommandations chiffrées et concrètes pour la période suivante.`;

      if (!ai) {
        res.status(503).json({
          error:
            "Le module IA n'est pas configuré sur ce serveur (variable GEMINI_API_KEY manquante).",
        });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Tu es un directeur commercial analytique et rigoureux. Analyse chaque compte commercial présent dans les données fournies, reste strictement fidèle aux chiffres en FCFA fournis et produis un rapport clair et directement exploitable.',
        },
      });

      const reportMarkdown = response.text;
      if (!reportMarkdown) {
        res.status(502).json({ error: "L'agent IA n'a retourné aucune synthèse." });
        return;
      }

      const reportId = makeId(periodType === 'mois' ? 'mnr' : 'wkr');
      const now = new Date().toISOString();
      const totalRevenue = dataset.reps.reduce(
        (s: number, r: { closedRevenue?: number }) => s + Number(r.closedRevenue || 0),
        0
      );
      const totalOpportunities = dataset.reps.reduce(
        (s: number, r: { opportunitiesCount?: number }) => s + Number(r.opportunitiesCount || 0),
        0
      );
      const title = `${periodType === 'mois' ? 'Rapport Mensuel' : 'Rapport Hebdomadaire'} — ${dataset.periodLabel}`;

      if (!clientSnapshot) {
        try {
          const sb = getSupabase();
          const { error: repErr } = await sb.from('weekly_reports').insert({
            id: reportId,
            title: clampStr(title, 180),
            period_type: periodType,
            period_label: clampStr(dataset.periodLabel, 100),
            summary_markdown: clampStr(reportMarkdown, 15000),
            total_revenue: Math.round(totalRevenue),
            total_opportunities: Math.round(totalOpportunities),
            active_reps_count: dataset.reps.length,
            dispatch_status: 'genere',
            recipient_emails_json: '[]',
            generated_by: req.authUser!.uid,
            created_at: now,
          });
          if (repErr) throw repErr;
          broadcastRefresh('all');
        } catch (dbErr) {
          console.warn('Skipped Supabase archive for weekly report:', dbErr);
        }
      }

      res.json({
        reportId,
        periodType,
        periodLabel: dataset.periodLabel,
        reportMarkdown,
        snapshot: {
          periodType,
          periodLabel: dataset.periodLabel,
          generatedByName: req.authUser!.displayName,
          reps: dataset.reps,
          weeklySeries: dataset.weeklySeries,
          stageBreakdown: dataset.stageBreakdown,
          recentFieldNotes: dataset.recentFieldNotes,
          aiSummary: reportMarkdown,
        },
        generatedAt: now,
      });
    } catch (err: unknown) {
      console.error('Gemini report error:', err);
      const message = err instanceof Error ? err.message : 'Erreur du service Gemini.';
      res.status(502).json({ error: `Erreur de génération IA : ${message}` });
    }
  });

  app.post(
    '/api/reports/weekly-pdf',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res: Response) => {
      try {
        let snapshot: ReportSnapshot | undefined = req.body?.reps ? (req.body as ReportSnapshot) : undefined;
        if (!snapshot) {
          const periodType: 'semaine' | 'mois' = req.body?.periodType === 'mois' ? 'mois' : 'semaine';
          const periodRef = typeof req.body?.periodRef === 'string' ? req.body.periodRef : undefined;
          const commercialUid =
            typeof req.body?.commercialUid === 'string' ? req.body.commercialUid : 'all';
          const dataset = await buildAllCommercialsPeriodDataset(periodType, periodRef, commercialUid);
          snapshot = {
            periodType,
            periodLabel: dataset.periodLabel,
            generatedByName: req.authUser!.displayName,
            reps: dataset.reps,
            weeklySeries: dataset.weeklySeries,
            stageBreakdown: dataset.stageBreakdown,
            recentFieldNotes: dataset.recentFieldNotes,
            aiSummary: typeof req.body?.aiSummary === 'string' ? req.body.aiSummary : '',
          };
        }
        const pdfBuffer = buildExecutivePdfBuffer(snapshot);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="Suivi-Commerciaux-${snapshot.periodType === 'mois' ? 'Mensuel' : 'Hebdo'}-${Date.now()}.pdf"`
        );
        res.send(pdfBuffer);
      } catch (err) {
        console.error('PDF generation error:', err);
        res.status(500).json({ error: 'Échec de génération du fichier PDF.' });
      }
    })
  );

  app.post('/api/reports/send-email', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const { snapshot, recipientEmails, periodType, periodRef, aiSummary } = req.body as {
        snapshot?: ReportSnapshot;
        recipientEmails?: string[];
        periodType?: 'semaine' | 'mois';
        periodRef?: string;
        aiSummary?: string;
      };
      if (!Array.isArray(recipientEmails)) {
        res.status(400).json({ error: 'Paramètres de diffusion invalides.' });
        return;
      }
      const cleanEmails = recipientEmails
        .filter((e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()))
        .slice(0, 20);

      let finalSnapshot = snapshot;
      if (!finalSnapshot || !Array.isArray(finalSnapshot.reps)) {
        const pt = periodType === 'mois' ? 'mois' : 'semaine';
        const dataset = await buildAllCommercialsPeriodDataset(pt, periodRef, 'all');
        finalSnapshot = {
          periodType: pt,
          periodLabel: dataset.periodLabel,
          generatedByName: req.authUser!.displayName,
          reps: dataset.reps,
          weeklySeries: dataset.weeklySeries,
          stageBreakdown: dataset.stageBreakdown,
          recentFieldNotes: dataset.recentFieldNotes,
          aiSummary: aiSummary || '',
        };
      }

      if (cleanEmails.length === 0) {
        res.status(400).json({ error: 'Veuillez renseigner au moins une adresse email destinataire valide.' });
        return;
      }

      const gmailAccessToken = req.header('X-Gmail-Access-Token')?.trim();
      if (gmailAccessToken) {
        const pdfBuffer = buildExecutivePdfBuffer(finalSnapshot);
        const gmailResult = await sendPdfViaGmailApi(
          gmailAccessToken,
          finalSnapshot,
          cleanEmails,
          pdfBuffer
        );
        if (!gmailResult.ok) {
          if (gmailResult.status === 401 || gmailResult.status === 403) {
            res.status(401).json({
              gmailAuthExpired: true,
              error:
                'L’autorisation Gmail a expiré ou est insuffisante. Cliquez sur « Connecter Gmail » pour autoriser l’envoi.',
            });
            return;
          }
          res.status(502).json({
            error: `Échec de l’envoi via Gmail : ${gmailResult.error || 'erreur inconnue'}.`,
          });
          return;
        }
        res.json({
          sent: true,
          via: 'gmail',
          smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
          recipientsCount: cleanEmails.length,
          message: `Rapport PDF envoyé directement via Gmail à ${cleanEmails.length} responsable(s).`,
        });
        return;
      }

      const result = await dispatchWeeklyEmail(finalSnapshot, cleanEmails);
      res.json({
        sent: result.sent,
        via: result.sent ? 'gmail_smtp' : 'none',
        smtpConfigured: result.smtpConfigured,
        recipientsCount: cleanEmails.length,
        message: result.sent
          ? `Rapport PDF envoyé via Gmail (${process.env.SMTP_HOST || 'smtp.gmail.com'}) à ${cleanEmails.length} responsable(s).`
          : 'Connectez votre compte Gmail via le bouton Google ci-dessus pour envoyer immédiatement, ou configurez SMTP_USER / SMTP_PASS Gmail dans Settings > Secrets pour l’envoi automatique du vendredi.',
      });
    } catch (err: unknown) {
      console.error('Email dispatch error:', err);
      const message = err instanceof Error ? err.message : 'Erreur Gmail';
      res.status(500).json({ error: `Échec d'envoi email : ${message}` });
    }
  });

  app.post('/api/reports/schedule-sync', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const { enabled, recipientEmails, snapshot } = req.body as {
      enabled?: boolean;
      recipientEmails?: string[];
      snapshot?: ReportSnapshot;
    };
    scheduledWeeklyConfig = {
      enabled: Boolean(enabled),
      recipientEmails: Array.isArray(recipientEmails) ? recipientEmails.slice(0, 20) : [],
      latestSnapshot: snapshot || scheduledWeeklyConfig.latestSnapshot,
    };
    res.json({
      synced: true,
      enabled: scheduledWeeklyConfig.enabled,
      smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
    });
  });

  // WebSocket Upgrade Handling
  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', 'http://localhost');
    if (reqUrl.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (reqUrl.pathname !== '/vite-ws') {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth') {
          const token = String(msg.token || '').trim();
          const authed = await resolveBearerUser(token);
          if (!authed) {
            ws.close(4003, 'Session invalide');
            return;
          }
          wsClients.set(ws, {
            uid: authed.uid,
            displayName: authed.displayName,
            role: authed.role,
          });
          ws.send(JSON.stringify({ type: 'auth:ok', uid: authed.uid }));
          broadcastPresence();
          return;
        }

        const sender = wsClients.get(ws);
        if (!sender) {
          ws.send(JSON.stringify({ type: 'error', error: 'Non authentifié' }));
          return;
        }

        if (msg.type === 'chat:send') {
          const recipientId = clampStr(msg.recipientId || 'all', 128);
          const channelId = clampStr(msg.channelId || 'general', 128);
          const content = clampStr(msg.content, 2000);
          if (!content) return;

          const eventPayload = JSON.stringify({
            type: 'chat:message',
            message: {
              id: clampStr(msg.id, 128) || makeId('msg'),
              channelId,
              recipientId,
              senderId: sender.uid,
              senderName: sender.displayName,
              senderRole: sender.role,
              content,
              createdAt: new Date().toISOString(),
            },
          });

          const alertPayload = JSON.stringify({
            type: 'push:alert',
            alert: {
              category: 'nouveau_message',
              title: `Nouveau message de ${sender.displayName}`,
              body: content.slice(0, 140),
              senderId: sender.uid,
              recipientId,
            },
          });

          for (const [sock, meta] of wsClients) {
            if (sock.readyState !== WebSocket.OPEN) continue;
            const isTarget =
              recipientId === 'all' || meta.uid === recipientId || meta.uid === sender.uid;
            if (isTarget) {
              sock.send(eventPayload);
              if (meta.uid !== sender.uid) {
                sock.send(alertPayload);
              }
            }
          }
        } else if (msg.type === 'alert:send') {
          const rawRecipient = clampStr(msg.recipientId || sender.uid, 128);
          const recipientId = sender.role === 'admin' ? rawRecipient : sender.uid;
          broadcastPushAlert(recipientId, {
            category: clampStr(msg.category || 'alerte_urgente', 60),
            title: clampStr(msg.title || 'Alerte — Gestion et suivi des commerciaux', 160),
            body: clampStr(msg.body, 600),
            senderId: sender.uid,
            senderName: sender.displayName,
          });
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => {
      if (wsClients.delete(ws)) {
        broadcastPresence();
      }
    });
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Erreur interne du serveur.' });
    }
  });

  const currentFilePath = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFilePath);
  const isCompiledServer = path.basename(currentFilePath) === 'server.js';
  const useProductionStatic = process.env.NODE_ENV === 'production' || isCompiledServer;

  if (!useProductionStatic) {
    process.env.DISABLE_HMR = 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server, path: '/vite-ws' },
        allowedHosts: true,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidateFromFile = path.resolve(currentDir, 'dist');
    const candidateFromCwd = path.resolve(process.cwd(), 'dist');
    const distDir = fs.existsSync(path.join(candidateFromFile, 'index.html'))
      ? candidateFromFile
      : candidateFromCwd;
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Gestion et suivi des commerciaux server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
