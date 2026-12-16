'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type SsomaLocale = 'en' | 'so' | 'ar';

export const LOCALE_LABELS: Record<SsomaLocale, string> = {
  en: 'English',
  so: 'Soomaali',
  ar: 'العربية',
};

interface TranslationPack {
  nav: {
    home: string;
    products: string;
    about: string;
    blog: string;
    contact: string;
    searchPlaceholder: string;
    signIn: string;
    account: string;
    dashboard: string;
    cart: string;
  };
  hero: {
    badge: string;
    headline: string;
    subtitle: string;
    primaryCta: string;
    secondaryCta: string;
    highlights: [string, string, string];
  };
  sections: {
    popularTitle: string;
    viewAllProducts: string;
    specialOffersTitle: string;
    browseOffers: string;
    howItWorksTitle: string;
    trustTitle: string;
  };
}

const DICTIONARIES: Record<SsomaLocale, TranslationPack> = {
  en: {
    nav: {
      home: 'Home',
      products: 'Products',
      about: 'About',
      blog: 'Blog',
      contact: 'Contact',
      searchPlaceholder: 'Search digital products, vouchers, software...',
      signIn: 'Sign In',
      account: 'Account',
      dashboard: 'Dashboard',
      cart: 'Cart',
    },
    hero: {
      badge: 'Verified Digital Marketplace',
      headline: 'Shop Smarter, Live Better.',
      subtitle:
        'Discover verified digital subscriptions, software keys, and gift vouchers with instant delivery via web dashboard and Telegram — settled securely using EVC Plus and Binance.',
      primaryCta: 'Browse Products',
      secondaryCta: 'Explore How It Works',
      highlights: ['Secure & Fast Access', 'Best Prices', 'Trusted Platform'],
    },
    sections: {
      popularTitle: 'Popular Products',
      viewAllProducts: 'View All Products',
      specialOffersTitle: 'Special Offers',
      browseOffers: 'Browse Offers',
      howItWorksTitle: 'How It Works',
      trustTitle: 'Why Customers Trust SSoma',
    },
  },
  so: {
    nav: {
      home: 'Bogga Hore',
      products: 'Alaabta',
      about: 'Nagu Saabsan',
      blog: 'Maqaallo',
      contact: 'Nala Soo Xiriir',
      searchPlaceholder: 'Raadi adeegyo dijitaal ah, furayaal, kaarar...',
      signIn: 'Gal',
      account: 'Akoonka',
      dashboard: 'Dashboard',
      cart: 'Dambiisha',
    },
    hero: {
      badge: 'Suuq Dijitaal ah oo La Hubiyay',
      headline: 'Shop Smarter, Live Better.',
      subtitle:
        'Ka hel rukumo dijitaal ah, furayaal software, iyo kaararka hadiyadda oo degdeg loo gaarsiiyo Dashboard-kaaga iyo Telegram — adigoo ku bixinaya EVC Plus iyo Binance.',
      primaryCta: 'Browse Products',
      secondaryCta: 'Explore How It Works',
      highlights: ['Helitaan Ammaan & Degdeg ah', 'Qiimaha Ugu Wanaagsan', 'Madal Lagu Kalsoon Yahay'],
    },
    sections: {
      popularTitle: 'Popular Products',
      viewAllProducts: 'View All Products',
      specialOffersTitle: 'Special Offers',
      browseOffers: 'Browse Offers',
      howItWorksTitle: 'Sida Ay U Shaqayso',
      trustTitle: 'Sababta Macaamiishu Ugu Kalsoon Yihiin SSoma',
    },
  },
  ar: {
    nav: {
      home: 'الرئيسية',
      products: 'المنتجات',
      about: 'من نحن',
      blog: 'المدونة',
      contact: 'تواصل معنا',
      searchPlaceholder: 'ابحث عن الاشتراكات الرقمية والبطاقات...',
      signIn: 'تسجيل الدخول',
      account: 'الحساب',
      dashboard: 'لوحة التحكم',
      cart: 'السلة',
    },
    hero: {
      badge: 'متجر رقمي موثوق ومعتمد',
      headline: 'Shop Smarter, Live Better.',
      subtitle:
        'احصل على اشتراكات رقمية موثقة، مفاتيح برامج، وبطاقات هدايا بتسليم فوري عبر حسابك وتيليجرام — مع دفع آمن عبر EVC Plus و Binance.',
      primaryCta: 'Browse Products',
      secondaryCta: 'Explore How It Works',
      highlights: ['وصول آمن وسريع', 'أفضل الأسعار', 'منصة موثوقة'],
    },
    sections: {
      popularTitle: 'Popular Products',
      viewAllProducts: 'View All Products',
      specialOffersTitle: 'Special Offers',
      browseOffers: 'Browse Offers',
      howItWorksTitle: 'كيف تعمل المنصة',
      trustTitle: 'لماذا يثق العملاء بمنصة SSoma',
    },
  },
};

interface LanguageContextValue {
  locale: SsomaLocale;
  setLocale: (next: SsomaLocale) => void;
  t: TranslationPack;
}

const STORAGE_KEY = 'ssoma_locale_v1';

const LanguageContext = createContext<LanguageContextValue>({
  locale: 'en',
  setLocale: () => undefined,
  t: DICTIONARIES.en,
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<SsomaLocale>('en');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'so' || saved === 'ar') {
        setLocaleState(saved);
      }
    } catch {
      // Ignore storage access restriction
    }
  }, []);

  function setLocale(next: SsomaLocale) {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failure
    }
  }

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      setLocale,
      t: DICTIONARIES[locale],
    }),
    [locale],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
