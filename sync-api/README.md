# sync-api (moved)

The SPA + API now follow the **deep-sapB1** layout:

- SPA: `sync-spa/src`
- API (Azure Functions + local Express): `sync-spa/api`

Use:

```bash
cd sync-spa/api
npm install
npm run start
```

Deploy is Azure Static Web Apps (see `.github/workflows/azure-static-web-apps.yml`).
