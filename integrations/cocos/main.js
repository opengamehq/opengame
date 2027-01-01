'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
let installing = false;

exports.load = function () {};
exports.unload = function () {};
exports.methods = {
  async installRuntime() {
    if (installing) throw new Error('OpenGame runtime installation is already in progress.');
    installing = true;
    try {
      const target = path.join(Editor.Project.path, 'assets', 'OpenGame');
      // This is a one-time import. Replacing scripts under existing UUIDs without
      // review could change the behavior of every scene that references them.
      const files = (await fs.readdir(path.join(__dirname, 'runtime'))).filter(name => name.endsWith('.ts')).sort();
      const contents = await Promise.all(files.map(name => fs.readFile(path.join(__dirname, 'runtime', name))));
      await fs.mkdir(target);
      for (let i = 0; i < files.length; i++) {
        await fs.writeFile(path.join(target, files[i]), contents[i], { flag: 'wx' });
      }
      await Editor.Message.request('asset-db', 'refresh-asset', 'db://assets/OpenGame');
      console.info('OpenGame runtime installed in assets/OpenGame. Attach OpenGameComponent to your bootstrap scene.');
      return { installed: true, directory: 'assets/OpenGame' };
    } catch (error) {
      // Keep any partial files for inspection; never erase a pre-existing folder.
      console.error('OpenGame installation stopped. Inspect assets/OpenGame before retrying. Existing files were preserved.');
      throw error;
    } finally { installing = false; }
  }
};
