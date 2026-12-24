import { build, context } from 'esbuild';
import { buildOptions } from './esbuild-config.mjs';

const watch = process.argv.includes('--watch');

const options = { ...buildOptions, minify: !watch };

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('watching frontend/src ...');
} else {
  await build(options);
  console.log('built public/javascripts/{app,auth,dashboard}.js');
}
