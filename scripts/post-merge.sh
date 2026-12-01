#!/bin/bash
set -e
pnpm install --frozen-lockfile
# Toda mudança de schema deve vir com uma migração SQL idempotente em
# lib/db/migrations/. Não rodar drizzle-kit push aqui: ele pode pedir confirmação
# interativa e tentar truncar tabelas para resolver diferenças de índice.
# O runner aplica cada migração uma única vez, controlado por schema_migrations.
pnpm --filter db migrate
