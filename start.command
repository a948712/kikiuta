#!/bin/bash
cd "$(dirname "$0")"
npm install --no-audit --no-fund --loglevel=error
node setup-electron.js || exit 1
npm start
