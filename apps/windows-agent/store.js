// Local JSON files (free, no database server) in the user's app-data folder.
const fs = require('fs'), path = require('path');
module.exports = (dir, name = 'calls.json', fallback = []) => {
  const file = path.join(dir, name);
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
  const save = (data) => { fs.mkdirSync(dir, { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, file); };
  return { load, save };
};
