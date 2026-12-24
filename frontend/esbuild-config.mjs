export const buildOptions = {
  entryPoints: {
    app: 'frontend/src/main.js',
    auth: 'frontend/src/auth.js',
    dashboard: 'frontend/src/dashboard.js'
  },
  bundle: true,
  sourcemap: true,
  outdir: 'public/javascripts'
};
