import { context } from 'esbuild';
import livereload from 'livereload';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOptions } from './esbuild-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Rebuild the frontend bundle whenever frontend/src changes.
const rebuildLogger = {
  name: 'rebuild-logger',
  setup(build) {
    let first = true;
    build.onEnd(result => {
      if (first) {
        first = false;
        return;
      }
      if (result.errors.length === 0) console.log('esbuild: rebuilt public/javascripts/app.js');
      else console.error('esbuild: build failed');
    });
  }
};

const ctx = await context({
  ...buildOptions,
  minify: false,
  plugins: [...buildOptions.plugins, rebuildLogger]
});
await ctx.watch();
console.log('esbuild: watching frontend/src/ -> public/javascripts/app.js');

// Refresh the browser whenever assets, backend sources, routes or config change.
const liveReloadServer = livereload.createServer({
  port: 35729,
  exts: ['html', 'css', 'js', 'png', 'gif', 'jpg', 'svg', 'scala', 'conf'],
  filesToReload: ['routes'],
  exclusions: [/\.map$/],
  delay: 0.25
});

liveReloadServer.watch([
  path.join(root, 'public'),
  path.join(root, 'app'),
  path.join(root, 'conf')
]);
console.log('livereload: watching public/, app/, conf/ on port 35729');
