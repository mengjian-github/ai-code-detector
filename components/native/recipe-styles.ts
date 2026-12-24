// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>.
// The page's geometry is the platform's layout kit (app/frame.css); the site's
// look is this recipe and the styles its engineer writes. Rules that fetch,
// execute or cover the page are not allowed in it.
//
// One neutral ground (cool grey), one ink surface, one vermilion that only the
// primary action and the tool's own flags wear. Everything else is a tone step.
export const recipeStyles: string = `
:root{
  --background:#F2F3F5;
  --surface:#FFFFFF;
  --text:#15171C;
  --accent:#C2331F;
  --on-accent:#FFFFFF;
  --secondary:#5A6170;
  --accent-deep:#A32918;
  --well:#F7F8FA;
  --line:#C6CBD5;
  --flag:3px;
  --radius:16px;
  --radius-control:10px;
  --font-heading:'Red Hat Display','Helvetica Neue',Arial,sans-serif;
  --font-body:'Red Hat Text','Helvetica Neue',Arial,sans-serif;
  --font-mono:'JetBrains Mono',ui-monospace,monospace;
  --ink:#15171C;
  --ink-soft:#5A6170;
  --ink-faint:#656B75;
  --line-soft:#E3E6EB;
}
html{background:var(--background);color:var(--text);font-family:var(--font-body);
  -webkit-text-size-adjust:100%}
body{margin:0;font-family:var(--font-body);font-size:16px;line-height:1.6}
h1,h2,h3,h4{font-family:var(--font-heading);font-weight:650;letter-spacing:-0.01em;
  text-wrap:balance;margin:0}
p{margin:0;text-wrap:pretty}
a{color:var(--accent);text-underline-offset:3px}
code,pre,.mono{font-family:var(--font-mono)}
:focus-visible{outline:3px solid rgba(194,51,31,0.45);outline-offset:2px}
::selection{background:rgba(194,51,31,0.18)}
img,svg{max-width:100%;height:auto}
button{font-family:inherit}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:0.01ms!important;transition-duration:0.01ms!important;
    scroll-behavior:auto!important}
}
`;
