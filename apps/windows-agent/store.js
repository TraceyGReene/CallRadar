// Local JSON store (free, no database server). Lives in the user's app-data folder.
const fs = require('fs'), path = require('path');
module.exports = (dir) => {
  const file = path.join(dir, 'calls.json');
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  const save = (calls) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(calls, null, 1)); };
  return { load, save };
};
