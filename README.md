# Denso Tech Workflow

React/TypeScript/Tailwind client and Fastify/PostgreSQL API for the Director, Designer and PPC workflows. The remaining roles retain protected blank workspaces. Uploaded files are private; saved changes retain audit history.

- **DigitalOcean deployment:** [Ubuntu Docker guide](deploy/DIGITALOCEAN.md) for `workflow.densotech.in` only, leaving the main website on its current hosting.
- **Other deployment options:** [VPS and SPanel guide](deploy/README.md).
- **Local backend:** [server setup](server/README.md).
- **Local frontend:** run `pnpm install`, `pnpm dev`, `pnpm test` and `pnpm build` from `client/`.
- **Backend checks:** run `pnpm test` and `pnpm build` from `server/`.

Production configuration requires PostgreSQL, private Cloudinary storage, HTTPS, secure cookies, and individual passwords. A domain or VPS purchase does not configure those services automatically. The deployment guide contains native/SPanel and container alternatives, account provisioning, certificate setup, backups, recovery and release checks. See [file storage](docs/storage.md) for Cloudinary setup and modular provider testing.

No live hosting credentials are committed. The deployment setup does not reset or migrate the local data automatically, generate a company landing page, or send real email.
