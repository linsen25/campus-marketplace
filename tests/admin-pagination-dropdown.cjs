const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p, 'utf8');
const css = read('components/ui/GlideSelect.module.css');
const option = css.slice(css.indexOf('.glide-select__option {'), css.indexOf(".glide-select__option[aria-selected='true']"));
assert.ok(option.includes('opacity var(--dropdown-content-enter)'));
assert.ok(!/transform\s*:|transition[^;]*\btransform\b/.test(option));
assert.match(css, /\.glide-select__list\s*\{[^}]*transform: translateY\(/s);
assert.match(css, /\.glide-select__check\s*\{[^}]*margin-inline-start: auto/s);
const admin = read('components/admin/admin-console.module.css');
assert.match(admin, /\.pagination\s*\{\s*justify-content:center;\s*margin-top:16px;\s*\}/);
for (const file of ['admin-directory','admin-audit','admin-reviews']) {
  const source = read(`components/admin/${file}.tsx`);
  assert.match(source, /\(stack\.length>1\|\|data\.next\)&&<div className=\{styles\.pagination\}>/);
  assert.ok(source.includes('Previous') && source.includes('Next'));
}
assert.match(read('pages/admin/index.tsx'), /stack.length>1\|\|next/);
console.log('PASS shared dropdown fixed row geometry and centered pagination visibility (static contract, not browser)');
