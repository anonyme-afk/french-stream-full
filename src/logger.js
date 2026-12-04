'use strict';
function line(level, site, op, msg, extra) {
  const t = new Date().toISOString();
  const s = `[${t}] [${level}] [${site || '-'}] [${op || '-'}] ${msg}${extra ? ' | ' + JSON.stringify(extra).slice(0, 500) : ''}\n`;
  if (process.env.FSF_VERBOSE || level === 'ERROR') console.log(s.trim());
}

module.exports = {
  info: (site, op, msg, extra) => line('INFO', site, op, msg, extra),
  warn: (site, op, msg, extra) => line('WARN', site, op, msg, extra),
  error: (site, op, msg, extra) => line('ERROR', site, op, msg, extra)
};
