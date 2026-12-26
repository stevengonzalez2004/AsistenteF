const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const template = fs.readFileSync(path.join(__dirname, '../../.env.example'), 'utf8');
fs.writeFileSync(path.join(__dirname, '../.env'),
  template.replace(/SECRET=$/gm, () => 'SECRET=' + randomBytes(48).toString('hex')),
  {flag:'wx', mode:0o600});
