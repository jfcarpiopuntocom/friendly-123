# friendly-123 blog design system v2.15

Reference: https://friendly123.com/ (production branding extraction and 1280×860 screenshot, 2026-12-10). Blog visual inspection: 1280×950 and 390×844 rendered from exact worker source e95f5b46e95293f2ee49f7e5050111583bc96338.

## Brand contract
Use authentic logo bytes from stable docs/img/logo-720.png (Git blob 0b887213b3b96e7aaf3bcfb8ed3eaa97ec2d47e7), served at /blog/assets/logo-0b887213.png. Do not redraw. Historical name is amigable-123. Primary forest #0A5C3B, charcoal #12161C, white, muted #4A5565, gold #F5B700 from landing. Five-color strip retains product identity. Landing specifies Outfit/Inter; blog retains Outfit display stack and chooses Source Sans 3/system body stack (Source Sans 3 is also an existing app font). No new external font fetches. Actual rendering depends on installed fonts/fallbacks.

## Editorial composition
White compact header, logo left, site navigation middle, forest CTA right; on narrow screens nav wraps into a second line. Short masthead, two asymmetric photography-led featured stories, then compact consistent thumbnail/text guide rows. Avoid giant empty hero, repeated identical cards, ornamental labels, fake metrics or marketing promises. Use approved vivid CDN imagery with separate credits and alt descriptions; no stock subject presented as a customer. Single-column on small screens; 2-column guide list becomes one column below 850px. All article URLs, metadata, date, canonical, RSS and sitemap preserved.

## Accessibility and performance
Native HTML details/summary for seven previews; titles link directly to individual articles. Single H1/main, meaningful alt, keyboard focus, skip link, 44px minimum interactive targets, reduced-motion preference. No runtime client JavaScript or added libraries. WCAG 2.2 full conformance, real screen-reader and Core Web Vitals are not certified.

## Sources and skills
- Extracted visual system: installed design skill, Firecrawl branding and inspected landing screenshot.
- https://github.com/anthropics/skills/tree/main/skills/frontend-design
- https://www.nngroup.com/articles/cards-component/
- https://www.nngroup.com/articles/layer-cake-pattern-scanning/
- https://www.w3.org/TR/WCAG22/

Keep blog Worker independent of application release and retain original article slugs. Source v2.15: https://github.com/jfcarpiopuntocom/friendly-123/blob/e95f5b46e95293f2ee49f7e5050111583bc96338/marketing/blog/worker.mjs.
