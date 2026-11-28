// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

const messageNamespaces = [
  'common', 'shell', 'connect', 'keymap', 'picker', 'keycodes', 'combos', 'macros',
  'settings', 'rgb', 'test', 'design', 'apps', 'actions', 'firmware',
]
const messages = (locale: string) => messageNamespaces.map(namespace => `${locale}/${namespace}.json`)

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  // WebHID only exists in the browser; the app is a static SPA.
  ssr: false,
  modules: ['shadcn-nuxt', '@nuxtjs/i18n'],
  shadcn: { prefix: '', componentDir: '@/components/ui' },
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    locales: [
      { code: 'en', language: 'en', name: 'English', files: messages('en') },
      { code: 'ru', language: 'ru', name: 'Русский', files: messages('ru') },
    ],
    detectBrowserLanguage: { useCookie: true, cookieKey: 'charybdis_language', redirectOn: 'all' },
  },
  // Emit entry points for public tools and legacy bookmarks on static hosts without SPA fallback.
  nitro: { prerender: { routes: ['/combos', '/macros', '/key-actions', '/firmware'] } },
  css: ['~/assets/css/main.css'],
  vite: {
    plugins: [tailwindcss()],
  },
  app: {
    head: { htmlAttrs: { class: 'dark' } },
    pageTransition: { name: 'page', mode: 'out-in' },
    // Connect screen ⇄ workbench: shell and content leave and enter together.
    layoutTransition: { name: 'page', mode: 'out-in' },
  },
  typescript: {
    tsConfig: { compilerOptions: { types: ['w3c-web-hid'] } },
  },
})
