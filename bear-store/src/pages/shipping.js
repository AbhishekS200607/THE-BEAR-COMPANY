/**
 * Shipping & Transit Logistics Policy Page
 */
export function render(container) {
  const page = document.createElement('div');
  page.className = 'w-full max-w-[900px] mx-auto px-4 sm:px-6 md:px-8 pt-20 md:pt-28 pb-32 md:pb-16 text-zinc-900';

  page.innerHTML = `
    <!-- Header -->
    <div class="text-center max-w-xl mx-auto mb-10 md:mb-12">
      <p class="font-headline text-xs font-bold uppercase tracking-widest text-zinc-400 mb-2">STANDARD COURIER DISPATCH</p>
      <h1 class="font-headline text-2xl sm:text-4xl font-extrabold uppercase tracking-tight text-zinc-950">Shipping &amp; Transit</h1>
      <p class="text-xs sm:text-sm text-zinc-500 mt-2">
        We ship through standard courier partners such as DTDC. We’ll confirm delivery availability, shipping charges, and estimated timing for your PIN code on WhatsApp. Tracking details are shared after dispatch.
      </p>
    </div>

    <!-- Key Shipping Facts -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4 mb-10">
      <div class="p-4 bg-white border border-zinc-200 rounded-none sm:rounded-sm">
        <span class="text-lg font-bold font-headline text-zinc-950">DTDC &amp; Partners</span>
        <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mt-1 font-headline">Standard Courier</p>
        <p class="text-[11px] text-zinc-500 mt-0.5">Courier partner may vary by order</p>
      </div>

      <div class="p-4 bg-white border border-zinc-200 rounded-none sm:rounded-sm">
        <span class="text-lg font-bold font-headline text-zinc-950">WhatsApp Confirmed</span>
        <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mt-1 font-headline">Charges &amp; Timing</p>
        <p class="text-[11px] text-zinc-500 mt-0.5">Confirmed for your PIN code before dispatch</p>
      </div>

      <div class="p-4 bg-white border border-zinc-200 rounded-none sm:rounded-sm">
        <span class="text-lg font-bold font-headline text-zinc-950">Post-Dispatch</span>
        <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mt-1 font-headline">Courier Tracking</p>
        <p class="text-[11px] text-zinc-500 mt-0.5">Consignment details shared on WhatsApp &amp; Track Order</p>
      </div>
    </div>

    <!-- How Shipping Confirmation Works -->
    <div class="bg-white border border-zinc-200 rounded-none sm:rounded-sm p-5 sm:p-8 shadow-xs mb-10">
      <h2 class="font-headline text-sm font-bold uppercase tracking-wider text-zinc-950 mb-4 pb-2 border-b border-zinc-100">How Shipping Confirmation Works</h2>
      <div class="divide-y divide-zinc-100 text-xs sm:text-sm">
        <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <div>
            <p class="font-bold font-headline text-zinc-900">1. Order Submission</p>
            <p class="text-[11px] text-zinc-500">Submit your order and delivery PIN code through our WhatsApp-assisted checkout.</p>
          </div>
          <span class="text-xs font-bold text-zinc-700 bg-zinc-100 px-2.5 py-1 rounded w-fit font-mono">Awaiting Confirmation</span>
        </div>

        <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <div>
            <p class="font-bold font-headline text-zinc-900">2. Availability, Charges &amp; Timing</p>
            <p class="text-[11px] text-zinc-500">Our store team confirms courier serviceability, shipping charges, and estimated timing for your PIN code on WhatsApp.</p>
          </div>
          <span class="text-xs font-bold text-zinc-700 bg-zinc-100 px-2.5 py-1 rounded w-fit font-mono">Confirmed on WhatsApp</span>
        </div>

        <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <div>
            <p class="font-bold font-headline text-zinc-900">3. Dispatch &amp; Tracking</p>
            <p class="text-[11px] text-zinc-500">Once dispatched via a standard courier partner such as DTDC, we share your consignment number and tracking link.</p>
          </div>
          <span class="text-xs font-bold text-zinc-700 bg-zinc-100 px-2.5 py-1 rounded w-fit font-mono">Shared After Dispatch</span>
        </div>
      </div>
    </div>

    <!-- Shipping Details -->
    <div class="bg-zinc-50 border border-zinc-200 rounded-none sm:rounded-sm p-6 text-xs text-zinc-600 space-y-3 leading-relaxed">
      <h3 class="font-headline text-xs font-bold uppercase tracking-wider text-zinc-900">Important Shipping Details</h3>
      <p>• <strong>Business Location:</strong> Ambalapuzha, Alappuzha, Kerala, India — 688561 (not open for walk-in visits or in-person returns).</p>
      <p>• <strong>Courier Partners:</strong> We ship through standard courier partners such as DTDC. The assigned courier may vary by order.</p>
      <p>• <strong>Tracking Updates:</strong> Tracking details and consignment numbers are shared after dispatch via WhatsApp and on the Track Order page.</p>
    </div>
  `;

  container.innerHTML = '';
  container.appendChild(page);
}

export default { render };

