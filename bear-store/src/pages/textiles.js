/**
 * Technical Textiles & Fabric Lab Page
 */
export function render(container) {
  const page = document.createElement('div');
  page.className = 'w-full max-w-[960px] mx-auto px-4 sm:px-6 md:px-8 pt-20 md:pt-28 pb-32 md:pb-16 text-zinc-900';

  const fabrics = [
    {
      name: 'Oversized Tee Cotton',
      tag: 'BEAR & SOW OVERSIZED TEES',
      desc: 'Selected for a relaxed, structured oversized drape and everyday training comfort. Confirmed fabric GSM and composition are listed on each product page once finalised.',
      specs: ['Relaxed Drop-Shoulder Drape', 'Breathable Everyday Knit', 'Confirmed GSM Listed Per Drop', 'Pre-Order & Drop Verified']
    },
    {
      name: 'SOW Sculpted Movement Knit',
      tag: 'SOW ACTIVEWEAR',
      desc: 'Designed for comfortable stretch, recovery, and confidence through training and daily movement. Exact fabric blend details are confirmed per product release.',
      specs: ['Multi-Directional Stretch', 'Supportive Contour Fit', 'Breathable Smooth Finish', 'Confirmed Specs Per Drop']
    }
  ];

  page.innerHTML = `
    <!-- Header -->
    <div class="text-center max-w-xl mx-auto mb-12">
      <p class="font-headline text-xs font-bold uppercase tracking-widest text-zinc-400 mb-2">FABRIC LAB &amp; INNOVATION</p>
      <h1 class="font-headline text-2xl sm:text-4xl font-extrabold uppercase tracking-tight text-zinc-950">Technical Textiles</h1>
      <p class="text-xs sm:text-sm text-zinc-500 mt-2">Every yarn is lab-tested for tensility, moisture vapor transmission, and wash durability.</p>
    </div>

    <!-- Fabrics Grid -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-6 mb-12">
      ${fabrics.map((f, idx) => `
        <div class="p-6 bg-white border border-zinc-200 rounded-none sm:rounded-sm flex flex-col justify-between shadow-2xs">
          <div>
            <div class="flex items-center justify-between mb-2">
              <span class="text-[10px] font-bold uppercase tracking-wider text-zinc-400 font-headline">${f.tag}</span>
              <span class="font-mono text-xs font-bold text-zinc-300">0${idx + 1}</span>
            </div>
            <h3 class="font-headline text-base sm:text-lg font-bold uppercase text-zinc-950 mb-2">${f.name}</h3>
            <p class="text-xs sm:text-sm text-zinc-600 leading-relaxed mb-4">${f.desc}</p>
          </div>

          <div class="pt-4 border-t border-zinc-100 space-y-1.5">
            ${f.specs.map(spec => `
              <div class="flex items-center gap-2 text-xs text-zinc-700">
                <span class="w-1.5 h-1.5 rounded-full bg-zinc-950 shrink-0"></span>
                <span class="font-medium">${spec}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `).join('')}
    </div>

    <!-- Fabric Transparency Banner -->
    <div class="p-6 sm:p-8 bg-zinc-950 text-white rounded-none sm:rounded-sm">
      <h3 class="font-headline text-base font-bold uppercase tracking-wider mb-2">Confirmed Product Specifications</h3>
      <p class="text-xs text-zinc-400 leading-relaxed max-w-2xl">
        We only publish exact GSM, fabric composition, and care instructions on individual product pages once the production batch is confirmed.
      </p>
    </div>
  `;

  container.innerHTML = '';
  container.appendChild(page);
}

export default { render };

