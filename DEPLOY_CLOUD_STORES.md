# Guide de publication — Google Cloud Run, Play Store & App Store

## 1. Lien Web (Google Cloud Run — Projet `ma-carte-maps`)

Votre application est déjà configurée pour Google Cloud Run (`Dockerfile`, `.dockerignore`, `cloudbuild.yaml`, port dynamique `process.env.PORT`).

Depuis votre terminal local équipé de `gcloud` :

```bash
gcloud config set project ma-carte-maps
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com

gcloud run deploy gestion-suivi-commerciaux \
  --source . \
  --region europe-west2 \
  --allow-unauthenticated \
  --session-affinity \
  --set-env-vars "ADMIN_LOGIN=Admin,ADMIN_PASSCODE=TajPlast@2026"
```

À la fin du déploiement, Google Cloud Run affiche votre URL publique HTTPS définitive (ex. `https://gestion-suivi-commerciaux-xxxx-nw.a.run.app`).

*(Pensez également à ajouter ce domaine dans Firebase Authentication → Paramètres → Domaines autorisés pour que Gmail OAuth et Firebase fonctionnent sur votre domaine Cloud Run.)*

---

## 2. Lien Google Play Store (Android — Trusted Web Activity / PWABuilder)

L'application dispose déjà d'un manifeste PWA complet, des icônes `192x192`, `512x512` et `maskable`, ainsi que de la route `/.well-known/assetlinks.json`.

1. Créez un compte **Google Play Console** (frais uniques de 25 $).
2. Allez sur [PWABuilder](https://www.pwabuilder.com) (ou utilisez `@bubblewrap/cli`) avec votre URL Web Cloud Run.
3. Générez le package Android (`.aab` + empreinte SHA-256).
4. Configurez ces variables d'environnement sur votre service Cloud Run afin d'activer `/.well-known/assetlinks.json` :
   - `ANDROID_PACKAGE_NAME` (ex. `com.tajplast.suivicommerciaux`)
   - `ANDROID_SHA256_FINGERPRINTS` (votre empreinte SHA-256 Play App Signing)
5. Importez le fichier `.aab` dans Google Play Console et soumettez la fiche pour obtenir votre lien `https://play.google.com/store/apps/details?id=...`.

---

## 3. Lien Apple App Store (iOS)

L'application inclut les balises Apple (`apple-touch-icon.png`, `apple-mobile-web-app-capable`) et la route `/.well-known/apple-app-site-association`.

1. Souscrivez au programme **Apple Developer** (99 $/an).
2. Utilisez **PWABuilder iOS** ou **Capacitor** (`@capacitor/ios` sur macOS avec Xcode) en pointant vers votre URL Cloud Run.
3. Configurez `APPLE_APP_ID` (`TEAM_ID.BUNDLE_ID`) sur Cloud Run si vous utilisez Universal Links.
4. Archivez et envoyez l'application via Xcode vers **App Store Connect** pour obtenir votre lien `https://apps.apple.com/...`.
