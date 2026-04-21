#!/bin/bash
set -e

npm install --legacy-peer-deps
npm run db:push --force 2>/dev/null || npm run db:push || true
