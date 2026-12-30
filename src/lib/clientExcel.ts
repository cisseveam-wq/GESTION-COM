import * as XLSX from 'xlsx';
import { clampText, FIELD_LIMITS } from './validation';

export interface ParsedClientRow {
  rowNumber: number;
  clientCode: string;
  companyName: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  city: string;
  sector: string;
  address: string;
  isValid: boolean;
  error?: string;
}

export interface ParsedExcelResult {
  sheetName: string;
  rows: ParsedClientRow[];
  validRows: ParsedClientRow[];
  invalidCount: number;
  detectedColumns: string[];
}

function normalizeHeader(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function pickField(normalizedRow: Record<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    const val = normalizedRow[alias];
    if (val !== undefined && val !== '') {
      return val;
    }
  }
  return '';
}

const HEADER_ALIASES = {
  clientCode: [
    'codeclient',
    'code',
    'clientcode',
    'codecli',
    'refclient',
    'referenceclient',
    'idclient',
    'identifiant',
    'numero',
    'numclient',
    'nclient',
    'matricule',
    'ref',
    'reference',
  ],
  companyName: [
    'entreprise',
    'nomentreprise',
    'raisonsociale',
    'societe',
    'company',
    'companyname',
    'client',
    'nomclient',
    'nomduclient',
    'etablissement',
    'nom',
  ],
  contactName: [
    'contactprincipal',
    'contact',
    'nomcontact',
    'interlocuteur',
    'responsable',
    'contactname',
    'personnecontact',
  ],
  contactPhone: [
    'telephone',
    'tel',
    'phone',
    'contactphone',
    'mobile',
    'portable',
    'whatsapp',
    'numero',
    'numtel',
    'cel',
  ],
  contactEmail: ['email', 'mail', 'courriel', 'contactemail', 'adresseemail', 'adressemail'],
  city: ['ville', 'zone', 'villezone', 'city', 'region', 'localite', 'commune'],
  sector: ['secteur', 'secteurdactivite', 'secteuractivite', 'activite', 'sector', 'domaine'],
  address: ['adresse', 'address', 'quartier', 'adressequartier', 'localisation', 'rue'],
};

export const MAX_EXCEL_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 1000;

export async function parseClientsExcelFile(file: File): Promise<ParsedExcelResult> {
  if (file.size > MAX_EXCEL_FILE_BYTES) {
    throw new Error('Le fichier dépasse la taille maximale autorisée (5 Mo).');
  }

  const ext = file.name.toLowerCase().split('.').pop() || '';
  if (!['xlsx', 'xls', 'csv'].includes(ext)) {
    throw new Error('Format non pris en charge. Utilisez un fichier .xlsx, .xls ou .csv.');
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('Le fichier Excel ne contient aucune feuille.');
  }

  const worksheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
    defval: '',
    raw: false,
  });

  if (rawRows.length === 0) {
    throw new Error('Aucune ligne de données trouvée dans la première feuille.');
  }

  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw new Error(
      `Ce fichier contient ${rawRows.length} lignes (maximum ${MAX_IMPORT_ROWS} clients par import).`
    );
  }

  const detectedColumns = Object.keys(rawRows[0] || {}).filter(
    (k) => k && !k.startsWith('__EMPTY')
  );

  const rows: ParsedClientRow[] = rawRows.map((raw, idx) => {
    const normalizedRow: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      const nk = normalizeHeader(k);
      if (nk) {
        normalizedRow[nk] = String(v ?? '').trim();
      }
    }

    const clientCode = clampText(
      pickField(normalizedRow, HEADER_ALIASES.clientCode),
      FIELD_LIMITS.clientCode
    );
    const rawCompany = clampText(
      pickField(normalizedRow, HEADER_ALIASES.companyName),
      FIELD_LIMITS.companyName
    );
    const rawContact = clampText(
      pickField(normalizedRow, HEADER_ALIASES.contactName),
      FIELD_LIMITS.contactName
    );
    // Avoid mapping phone column twice if header is simply "numero" and clientCode already took it
    const phoneAliases = clientCode
      ? HEADER_ALIASES.contactPhone.filter((a) => a !== 'numero')
      : HEADER_ALIASES.contactPhone;
    const contactPhone = clampText(pickField(normalizedRow, phoneAliases), FIELD_LIMITS.phone);
    const contactEmail = clampText(
      pickField(normalizedRow, HEADER_ALIASES.contactEmail),
      FIELD_LIMITS.email
    );
    const city = clampText(pickField(normalizedRow, HEADER_ALIASES.city), FIELD_LIMITS.city);
    const sector = clampText(pickField(normalizedRow, HEADER_ALIASES.sector), FIELD_LIMITS.sector);
    const address = clampText(
      pickField(normalizedRow, HEADER_ALIASES.address),
      FIELD_LIMITS.address
    );

    const companyName = rawCompany || rawContact;
    const contactName = rawContact || rawCompany;
    const isValid = Boolean(companyName);

    return {
      rowNumber: idx + 2,
      clientCode,
      companyName,
      contactName,
      contactPhone,
      contactEmail,
      city,
      sector,
      address: address || city,
      isValid,
      ...(isValid ? {} : { error: 'Nom d’entreprise ou de contact manquant' }),
    };
  });

  const validRows = rows.filter((r) => r.isValid);
  return {
    sheetName,
    rows,
    validRows,
    invalidCount: rows.length - validRows.length,
    detectedColumns,
  };
}

export function downloadClientsExcelTemplate(): void {
  const sample = [
    {
      'Code client': 'CL-001',
      Entreprise: 'Établissements Diallo & Fils',
      'Contact principal': 'Moussa Diallo',
      Téléphone: '+225 07 00 00 00 01',
      Email: 'diallo@exemple.com',
      'Ville / Zone': 'Abidjan',
      Secteur: 'Commerce général',
      Adresse: 'Zone industrielle Yopougon',
    },
    {
      'Code client': 'CL-002',
      Entreprise: 'Quincaillerie du Port',
      'Contact principal': 'Awa Koné',
      Téléphone: '+225 05 00 00 00 02',
      Email: 'contact@quincaillerie.example',
      'Ville / Zone': 'San-Pédro',
      Secteur: 'BTP',
      Adresse: 'Avenue du Port',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sample);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 30 },
    { wch: 22 },
    { wch: 20 },
    { wch: 28 },
    { wch: 16 },
    { wch: 20 },
    { wch: 28 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Clients');
  XLSX.writeFile(wb, 'modele_import_clients.xlsx');
}
