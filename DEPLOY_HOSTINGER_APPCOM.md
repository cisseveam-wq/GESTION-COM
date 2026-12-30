# Déploiement sur `appcom.tajplast.com` avec MySQL Hostinger

Le serveur backend (`server.ts` + `server/db.ts`) est prêt pour fonctionner directement avec votre base de données MySQL Hostinger et votre sous-domaine `appcom.tajplast.com`.

## 1. Variables d'environnement à configurer sur Hostinger (`.env` ou Node.js App Settings)

Créez le fichier `.env` sur votre serveur Hostinger (ou renseignez ces variables dans **hPanel → Sites Web → Application Node.js**) :

```env
NODE_ENV=production
APP_URL=https://appcom.tajplast.com

# Base de données MySQL Hostinger
MYSQL_HOST=srv512.hstgr.io
MYSQL_PORT=3306
MYSQL_DATABASE=u795195017_gestcom
MYSQL_USER=u795195017_gestcom_user
MYSQL_PASSWORD=VOTRE_MOT_DE_PASSE_MYSQL
MYSQL_SSL=false

# Accès Administrateur & Clé de session
ADMIN_LOGIN=Admin
ADMIN_PASSCODE=VOTRE_MOT_DE_PASSE_ADMIN
SESSION_SECRET=GENERER_UNE_CHAINE_ALEATOIRE_LONGUE
GEMINI_API_KEY=VOTRE_CLE_GEMINI
```

> Les tables MySQL (`commercial_accounts`, `clients`, `client_orders`, `prospectings`, `direct_purchases`, `field_reports`, `tasks`, `chat_messages`, `notifications`, `weekly_reports`, `app_settings`, `admin_auth`) sont créées automatiquement au démarrage du serveur. Vous pouvez aussi importer `database/schema.mysql.sql` dans phpMyAdmin si souhaité.

## 2. Étapes de mise en ligne sur Hostinger (`appcom.tajplast.com`)

1. **Créez le sous-domaine** `appcom.tajplast.com` dans **hPanel → Domaines → Sous-domaines** (ou créez une application **Node.js Web App** sur Hostinger liée à `appcom.tajplast.com`, fichier d'entrée **`server.js`**, Node.js 20+ / 22 recommandé).
2. **Autorisez MySQL** dans **hPanel → Bases de données → MySQL distant** si le serveur applicatif tourne en dehors de `srv512.hstgr.io` (ou utilisez `127.0.0.1` / `localhost` si Node.js et MySQL sont hébergés sur le même serveur Hostinger).
3. **Déployez le code** (via Git ou export ZIP de votre projet) puis exécutez :
   ```bash
   npm install
   npm run build
   npm run start
   ```
   *(La commande `npm run build` génère `dist/` et `server.js`, puis `npm run start` lance directement `node server.js`.)*
4. **Vérifiez la santé MySQL** en ouvrant `https://appcom.tajplast.com/api/health` : vous devez voir `"dbEngine": "mysql"` et `"dbConnected": true`.
5. **Firebase & Gmail OAuth** : ajoutez `appcom.tajplast.com` dans **Firebase Console → Authentication → Paramètres → Domaines autorisés** et dans les origines JavaScript autorisées de votre client OAuth Google Cloud.
