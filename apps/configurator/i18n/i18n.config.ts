const russianPlurals = new Intl.PluralRules('ru')

export default defineI18nConfig(() => ({
  fallbackLocale: 'en',
  pluralRules: {
    ru(choice, forms, defaultRule) {
      if (forms < 3) return defaultRule!(choice, forms)
      if (forms === 4 && choice === 0) return 0
      const category = russianPlurals.select(choice)
      const index = category === 'one' ? 0 : category === 'few' ? 1 : 2
      return forms === 4 ? index + 1 : index
    },
  },
}))
