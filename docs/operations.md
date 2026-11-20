# Operations

## Database backup

Use PostgreSQL's custom archive format. Keep archives outside the repository, restrict access to them, and encrypt backup storage at rest. Backups contain account and report data. Supply connection details through a restricted `PGSERVICEFILE`/`PGPASSFILE` or the deployment secret manager; do not put passwords in command history or logs.

```sh
pg_dump --dbname="service=manacq-backup-source" \
  --format=custom --no-owner --no-privileges \
  --file="$BACKUP_FILE"
pg_restore --list "$BACKUP_FILE"
```

Do not overwrite an existing archive. Record its SHA-256 checksum and copy it only to approved encrypted storage. Backup frequency and retention duration remain unset until the service owner approves recovery objectives and data-retention requirements.

## Restore rehearsal

Restore to a newly created, empty database. Never use `pg_restore --clean` against a database that may contain needed data.

```sh
createdb --maintenance-db="service=manacq-restore-admin" "$RESTORE_DATABASE"
pg_restore --dbname="service=manacq-restore-target" \
  --no-owner --no-privileges --exit-on-error "$BACKUP_FILE"
```

The restore target service must point to the newly created database. Validate the schema migration versions, row counts for retained entities, and foreign-key relationships before starting the API and worker. Run application integration tests against a separate disposable database; do not run destructive tests against a restored recovery copy.

### Disposable restore rehearsal

On 2026-11-20, a custom-format archive of `manacq_network_monitoring_test` was restored into a newly created disposable `_test` database. User, campus, device, check, run, observation, incident, problem-report and message counts matched, and the application migration command reported the restored schema up to date. This verifies the local PostgreSQL 18.3 backup/restore path only; it is not a production backup or recovery-time test.

## Proof-of-concept boundary

This project is a proof of concept and will not be deployed. Do not install production services, pilot against real equipment, automate production backups, or switch traffic as part of this work. Keep all probes on controlled fixtures and all database rehearsal work on disposable databases. The legacy application and database remain untouched.
