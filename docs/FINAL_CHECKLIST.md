# Final submission checklist

Dec 3, 2026 code freeze. The graded artifact is the git tag `final` plus the PDF report the founders write. This page tracks what is left. Do not invent report text or AI-log examples here.

## Tag and repository

- [ ] After this stack is merged into `main`, create the annotated tag on that freeze commit:

```bash
git checkout main
git pull
git tag -a final -m "SOEN 387 Fall 2026 code freeze"
git push origin final
```

- [ ] Nothing required for grading lives only on a local branch.
- [ ] The instructor and TA are collaborators, or the repository is public. Put their GitHub names on issue #34 once the team has them.
- [ ] Submit the GitHub URL: https://github.com/RobertMounsef/BookToday

## Founders and commits

- [ ] Noah Afriat has access and has commits under his own GitHub account.
- [ ] Robert Mounsef has commits under his own GitHub account.

## README and how to run

The README must still match the commands that run the service:

```bash
cp .env.example .env
npm install
docker compose up --build
```

```bash
npm install --prefix web
npm run dev --prefix web
```

```bash
npm test
npm run lint
npm run build
npm run lint:openapi
npm run migrate
npm run contract:schemathesis
npm run race:holds
```

Health checks, once issue #30 is merged:

```bash
curl -i http://localhost:3000/healthz
curl -i http://localhost:3000/readyz
```

## Secrets and dumps

- [ ] `git log` and the tree contain no secrets, `.env` files, or committed database dumps.
- [ ] `.env` stays untracked. Only `.env.example` is in git.

## Report (founders write this; do not generate a fake report)

- [ ] Overview
- [ ] Contract and the `preferredChannel` change
- [ ] Architecture
- [ ] Data model and concurrency
- [ ] Foreign integration and failure handling
- [ ] Security self-review with one named attack
- [ ] 3 to 5 real AI-log examples in `docs/AI_LOG.md`
- [ ] Who did what
- [ ] Limitations
- [ ] How to run the service
