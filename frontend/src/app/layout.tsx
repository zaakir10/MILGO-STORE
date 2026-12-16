import type { Metadata, Viewport } from 'next';
import { ClerkProvider } from '@clerk/nextjs';
import './globals.css';
import { ThemeProvider } from '@/components/providers/ThemeProvider';
import { SsomaAuthProvider } from '@/components/providers/AuthProvider';
import { LanguageProvider } from '@/components/providers/LanguageProvider';
import { CartProvider } from '@/components/providers/CartProvider';
import { PwaProvider } from '@/components/pwa/PwaProvider';
import { AppChrome } from '@/components/layout/AppChrome';
import { CLERK_CONFIGURED, SITE_URL } from '@/lib/env';

const THEME_INIT_SCRIPT = `(function(){try{var k='ssoma_theme_v1';var d='ssoma_dash_theme_v1';var s=localStorage.getItem(k)||localStorage.getItem(d);var isDark=s==='dark';var r=document.documentElement;if(isDark){r.classList.add('dark');r.style.colorScheme='dark';}else{r.classList.remove('dark');r.style.colorScheme='light';}}catch(e){}try{window.__ssomaDeferredPwaPrompt=null;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__ssomaDeferredPwaPrompt=e;});window.addEventListener('appinstalled',function(){window.__ssomaDeferredPwaPrompt=null;try{localStorage.setItem('ssoma_pwa_installed_v1','1');}catch(err){}});}catch(e){}})();`;

const CLERK_APPEARANCE = {
  variables: {
    colorPrimary: '#4F46E5',
    borderRadius: '0.75rem',
  },
  elements: {
    card: 'bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#273449] shadow-elevated rounded-2xl',
    headerTitle: 'text-[#0F172A] dark:text-[#F8FAFC] font-bold',
    headerSubtitle: 'text-[#475569] dark:text-[#94A3B8]',
    socialButtonsBlockButton:
      'bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#273449] text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B]/80 hover:border-[#4F46E5]/40 transition-colors',
    formButtonPrimary:
      'bg-[#4F46E5] text-white font-semibold hover:bg-[#4338CA] transition-colors shadow-sm',
    formFieldInput:
      'bg-[#F8FAFC] dark:bg-[#0B1120] border border-[#E2E8F0] dark:border-[#273449] text-[#0F172A] dark:text-[#F8FAFC] focus:border-[#4F46E5] dark:focus:border-[#818CF8]',
    footerActionLink:
      'text-[#4F46E5] dark:text-[#818CF8] font-semibold hover:text-[#4338CA] dark:hover:text-[#A5B4FC]',
  },
} as const;

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F8FAFC' },
    { media: '(prefers-color-scheme: dark)', color: '#0B1120' },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: 'SSOM',
  manifest: '/manifest.webmanifest',
  title: {
    default: 'SSoma Store — Digital Products & Subscriptions',
    template: '%s | SSoma',
  },
  description:
    'Shop verified digital subscriptions, software licenses, and gift vouchers with instant encrypted delivery via web dashboard and Telegram, settled via Sifalo Pay, EVC Plus, and Binance.',
  icons: {
    icon: [
      { url: '/icons/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    title: 'SSOM',
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
  },
  keywords: [
    'SSoma',
    'digital products marketplace',
    'digital subscriptions',
    'gift cards',
    'Sifalo Pay',
    'EVC Plus digital store',
    'Binance USDT subscriptions',
  ],
  openGraph: {
    title: 'SSoma — Digital Products Store',
    description:
      'Verified digital subscriptions, vouchers, and software activations delivered instantly via Sifalo Pay, EVC Plus, and Binance.',
    type: 'website',
    siteName: 'SSoma',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const appShell = (
    <ThemeProvider>
      <LanguageProvider>
        <CartProvider>
          <SsomaAuthProvider>
            <PwaProvider>
              <AppChrome>{children}</AppChrome>
            </PwaProvider>
          </SsomaAuthProvider>
        </CartProvider>
      </LanguageProvider>
    </ThemeProvider>
  );

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        suppressHydrationWarning
        className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A] antialiased transition-colors duration-150 dark:bg-[#0B1120] dark:text-[#F8FAFC]"
      >
        {CLERK_CONFIGURED ? (
          <ClerkProvider
            afterSignOutUrl="/"
            signInUrl="/sign-in"
            signUpUrl="/sign-up"
            signInFallbackRedirectUrl="/products"
            signUpFallbackRedirectUrl="/products"
            appearance={CLERK_APPEARANCE}
          >
            {appShell}
          </ClerkProvider>
        ) : (
          appShell
        )}
      </body>
    </html>
  );
}
