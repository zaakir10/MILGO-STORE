import React from 'react';
import Link from 'next/link';
import { ArrowRight, Sparkles, Tag } from 'lucide-react';
import { safeServerFetch, type Paged, type PublicProduct } from '@/lib/api';
import { formatUsd } from '@/lib/format';
import { resolveMediaUrl } from '@/lib/sanitizeHtml';

export async function SpecialOffersSection() {
  const offerData = await safeServerFetch<Paged<PublicProduct>>(
    '/catalog/products?offers=true&limit=4',
    {
      items: [],
      total: 0,
      page: 1,
      limit: 4,
      hasMore: false,
    },
    0,
  );

  // Keep only genuinely discounted items (compareAtPrice > price)
  const realOffers = offerData.items.filter(
    (p) => typeof p.compareAtPrice === 'number' && p.compareAtPrice > p.price,
  );

  return (
    <section
      aria-labelledby="special-offers-heading"
      className="bg-[#F8FAFC] py-10 transition-colors duration-150 dark:bg-[#0B1120] sm:py-14"
    >
      <div className="ssoma-container">
        <div className="overflow-hidden rounded-3xl border border-[#273449] bg-[#0F172A] p-7 text-[#F8FAFC] shadow-elevated dark:bg-[#111827] sm:p-10 lg:p-12">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
            {/* Left Copy */}
            <div className="lg:col-span-5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#818CF8]/30 bg-[#4F46E5]/20 px-3 py-1 text-xs font-semibold text-[#C7D2FE]">
                <Sparkles className="h-3.5 w-3.5 text-[#818CF8]" />
                Verified Deals
              </span>

              <h2
                id="special-offers-heading"
                className="mt-4 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl"
              >
                Special Offers
              </h2>

              <p className="mt-3 text-sm leading-relaxed text-[#94A3B8] sm:text-base">
                {realOffers.length > 0
                  ? `${realOffers.length} active ${realOffers.length === 1 ? 'promotion is' : 'promotions are'} live right now with verified catalog price reductions and instant digital delivery.`
                  : 'Explore promotional pricing on verified subscriptions and gift vouchers whenever real discounts are configured in the catalog.'}
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link href="/products?offers=true" className="ssoma-btn-primary !px-6 !py-3">
                  Browse Offers
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>

            {/* Right Promotional Grid */}
            <div className="lg:col-span-7">
              {realOffers.length > 0 ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {realOffers.map((offer) => {
                    const orig = offer.compareAtPrice as number;
                    const pct = Math.round(((orig - offer.price) / orig) * 100);
                    const offerImage = resolveMediaUrl(offer.image);
                    return (
                      <Link
                        key={offer.id}
                        href={`/products/${offer.slug}`}
                        className="group flex items-center gap-3.5 rounded-2xl border border-[#273449] bg-[#1E293B] p-3.5 transition-colors hover:border-[#818CF8]/60"
                      >
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1.5">
                          {offerImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={offerImage}
                              alt={offer.name}
                              className="h-full w-full object-contain object-center"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[10px] font-bold text-[#4F46E5]">
                              {offer.providerName || 'SSoma'}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <span className="inline-flex items-center gap-1 rounded bg-[#16A34A]/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            Save {pct}%
                          </span>
                          <p className="mt-1 line-clamp-1 text-sm font-bold text-[#F8FAFC] group-hover:text-[#818CF8]">
                            {offer.name}
                          </p>
                          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                            <span className="text-sm font-extrabold text-[#F8FAFC]">
                              {formatUsd(offer.price, offer.currency)}
                            </span>
                            <span className="text-xs text-[#94A3B8] line-through">
                              {formatUsd(orig, offer.currency)}
                            </span>
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl border border-[#273449] bg-[#1E293B]/60 p-8 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#4F46E5]/20 text-[#818CF8]">
                    <Tag className="h-6 w-6" />
                  </div>
                  <p className="mt-3 text-base font-bold text-[#F8FAFC]">
                    No Active Promotional Offers Right Now
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#94A3B8]">
                    All discounts displayed on SSoma reflect real configured product markdowns.
                    Check the main catalog or browse upcoming promotions anytime.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
