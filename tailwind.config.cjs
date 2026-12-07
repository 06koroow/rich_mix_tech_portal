// Tailwind build config (was inline in index.html for the Play CDN).
// Colours point at the CSS variables in css/app.css, which stays the single
// place to re-skin the portal. Rebuild with `npm run build:css`.
module.exports = {
  content: ['./index.html', './js/**/*.js', './data/**/*.js'],
  theme: {
    extend: {
      colors: {
        bg:        'var(--bg)',
        panel:     'var(--panel)',
        panel2:    'var(--panel-2)',
        line:      'var(--line)',
        ink:       'var(--ink)',
        muted:     'var(--muted)',
        accent:    'var(--accent)',
        'accent-ink': 'var(--accent-ink)',
        ok:        'var(--ok)',
        info:      'var(--info)',
        danger:    'var(--danger)',
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        sans:    ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono:    ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: { xl2: '1rem' },
    },
  },
};
