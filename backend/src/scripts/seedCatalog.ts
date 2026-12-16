import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { Category, Product } from '../models/index.js';
import { encryptSensitivePayload } from '../utils/security.js';
import { logger } from '../utils/logger.js';

/**
 * Optional catalog bootstrap script (`npm --prefix backend run seed:catalog`).
 * Populates clean commercial categories and starter digital product listings if none exist.
 * Never creates fake orders, fake customers, or fake revenue statistics.
 */
async function seedCatalog() {
  const connected = await connectDB();
  if (!connected) {
    throw new Error('MONGODB_URI is required to seed the catalog');
  }

  const starterCategories = [
    {
      name: 'AI & Productivity',
      slug: 'ai-productivity',
      description: 'Premium AI assistants, coding copilots, and workspace subscriptions.',
      icon: 'Cpu',
      sortOrder: 1,
    },
    {
      name: 'Streaming & Entertainment',
      slug: 'streaming-entertainment',
      description: 'Global video, music, and digital entertainment memberships.',
      icon: 'Tv',
      sortOrder: 2,
    },
    {
      name: 'Creative & Design',
      slug: 'creative-design',
      description: 'Professional creative suites, video editing, and brand tools.',
      icon: 'Palette',
      sortOrder: 3,
    },
    {
      name: 'Gaming & Gift Cards',
      slug: 'gaming-gift-cards',
      description: 'Instant redeem codes, console wallet top-ups, and game passes.',
      icon: 'Gamepad2',
      sortOrder: 4,
    },
    {
      name: 'Security & Cloud',
      slug: 'security-cloud',
      description: 'Encrypted VPNs, cloud storage, and developer infrastructure credits.',
      icon: 'ShieldCheck',
      sortOrder: 5,
    },
  ];

  for (const cat of starterCategories) {
    await Category.findOneAndUpdate(
      { slug: cat.slug },
      { $setOnInsert: { ...cat, isPublished: true } },
      { upsert: true },
    );
  }

  const existingProducts = await Product.countDocuments();
  if (existingProducts === 0) {
    await Product.create([
      {
        name: 'ChatGPT Plus — 1 Month Digital Access',
        slug: 'chatgpt-plus-1-month',
        shortDescription: 'Full access to flagship reasoning models, file analysis, and fast response priority.',
        description:
          'Unlock advanced AI reasoning, data analysis, custom workflows, and image generation for 30 days. Fulfilled via verified SSoma automated supplier network.',
        benefits: [
          'Priority access during peak global hours',
          'Advanced reasoning, coding, and document analysis',
          'Encrypted credential delivery directly to your SSoma Dashboard',
        ],
        features: ['30-Day Validity', 'Verified Partner Fulfillment', 'Instant Dashboard Access'],
        image: 'https://images.unsplash.com/photo-1677442136019-21780ecad995?auto=format&fit=crop&w=900&q=80',
        categorySlug: 'ai-productivity',
        providerName: 'OpenAI',
        price: 2200,
        compareAtPrice: 2500,
        currency: 'USD',
        availability: 'IN_STOCK',
        deliveryType: 'READY_ACCOUNT',
        deliveryInstructions: 'Sign in with the delivered account credentials inside your private dashboard.',
        isFeatured: true,
        isPopular: true,
        source: 'SUPPLIER',
        supplierCost: 1750,
        supplierRef: { provider: 'OpenAI', productSlug: 'chatgpt-plus-1m' },
        isPublished: true,
      },
      {
        name: 'Spotify Premium Individual — 3 Months Voucher',
        slug: 'spotify-premium-3-months',
        shortDescription: 'Ad-free lossless music streaming, offline downloads, and unlimited skips.',
        description:
          'Redeemable 3-month digital voucher code for ad-free music and podcasts across mobile, desktop, and smart speakers.',
        benefits: [
          'Instant digital coupon code redemption',
          'Offline listening & high-bitrate audio',
          'No recurring card attachment required',
        ],
        features: ['90-Day Subscription', 'Global Digital Code', 'Single-Click Redeem'],
        image: 'https://images.unsplash.com/photo-1614680376593-902f74cf0d41?auto=format&fit=crop&w=900&q=80',
        categorySlug: 'streaming-entertainment',
        providerName: 'Spotify',
        price: 1450,
        compareAtPrice: 1800,
        currency: 'USD',
        availability: 'IN_STOCK',
        deliveryType: 'COUPON',
        deliveryInstructions: 'Redeem your voucher code at spotify.com/redeem.',
        isFeatured: true,
        isPopular: true,
        source: 'SUPPLIER',
        supplierCost: 1100,
        supplierRef: { provider: 'Spotify', productSlug: 'spotify-3m-code' },
        isPublished: true,
      },
      {
        name: 'Canva Pro Team Activation — 1 Year Invite Link',
        slug: 'canva-pro-1-year-link',
        shortDescription: 'Premium templates, Brand Kit, background remover, and 100M+ stock assets.',
        description:
          'Activate Canva Pro features directly via an official invitation activation link without sharing your personal password.',
        benefits: [
          'Direct activation link — keep your own private projects',
          '1-click Background Remover & Magic Resize',
          'Full library of premium fonts, graphics, and video clips',
        ],
        features: ['12-Month Access', 'Activation Link Delivery', 'Zero Password Sharing'],
        image: 'https://images.unsplash.com/photo-1626785774573-4b799315345d?auto=format&fit=crop&w=900&q=80',
        categorySlug: 'creative-design',
        providerName: 'Canva',
        price: 1900,
        compareAtPrice: 2900,
        currency: 'USD',
        availability: 'IN_STOCK',
        deliveryType: 'LINK',
        deliveryInstructions: 'Open the delivered activation link while signed into your Canva account.',
        isFeatured: true,
        isPopular: false,
        source: 'SUPPLIER',
        supplierCost: 1300,
        supplierRef: { provider: 'Canva', productSlug: 'canva-pro-1y' },
        isPublished: true,
      },
      {
        name: 'PlayStation Store $25 USD Gift Card (US Region)',
        slug: 'psn-25-usd-gift-card',
        shortDescription: 'Official $25 USD PlayStation Network wallet top-up code.',
        description:
          'Instantly fund your US PlayStation Network wallet to purchase PS5/PS4 games, add-ons, or PlayStation Plus memberships.',
        benefits: [
          '12-digit redeemable PSN voucher code',
          'Works on PS5, PS4, and PlayStation App',
          'Never expires once redeemed to wallet',
        ],
        features: ['US Region Account', '$25.00 Wallet Credit', 'Coupon Code Delivery'],
        image: 'https://images.unsplash.com/photo-1606144042614-b2417e99c4e3?auto=format&fit=crop&w=900&q=80',
        categorySlug: 'gaming-gift-cards',
        providerName: 'PlayStation',
        price: 2650,
        currency: 'USD',
        availability: 'IN_STOCK',
        deliveryType: 'COUPON',
        deliveryInstructions: 'Go to PlayStation Store > Redeem Codes and enter your 12-digit voucher.',
        isFeatured: false,
        isPopular: true,
        source: 'SUPPLIER',
        supplierCost: 2425,
        supplierRef: { provider: 'PlayStation', productSlug: 'psn-25-us' },
        isPublished: true,
      },
      {
        name: 'CapCut Pro Creator Pass — 1 Month',
        slug: 'capcut-pro-1-month',
        shortDescription: '4K 60fps export, AI auto-captions, cloud sync, and pro transitions.',
        description:
          'Elevate short-form and commercial video production with full CapCut Pro desktop and mobile creator tools.',
        benefits: [
          'AI Auto-Captions & vocal isolation',
          'Pro keyframe effects and color grading LUTs',
          'Encrypted READY_ACCOUNT fulfillment',
        ],
        features: ['30-Day Pro Access', 'Desktop & Mobile', 'Verified Delivery'],
        image: 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=900&q=80',
        categorySlug: 'creative-design',
        providerName: 'CapCut',
        price: 950,
        compareAtPrice: 1200,
        currency: 'USD',
        availability: 'IN_STOCK',
        deliveryType: 'READY_ACCOUNT',
        deliveryInstructions: 'Sign in on CapCut Desktop or Mobile using the delivered account details.',
        isFeatured: true,
        isPopular: true,
        source: 'MANUAL',
        supplierCost: 600,
        manualStock: [
          encryptSensitivePayload({
            username: 'creator_demo_stock@ssoma.store',
            note: 'Replace with live stock before commercial launch',
          }),
        ],
        isPublished: false, // Unpublished sample manual stock item until admin loads live inventory
      },
    ]);
  }

  logger.info('Catalog seed completed cleanly');
  await mongoose.disconnect();
}

void seedCatalog();
