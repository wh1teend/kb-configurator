const legacyTabs: Readonly<Record<string, string | undefined>> = {
  '/combos': 'combos',
  '/macros': 'macros',
  '/key-actions': 'tapdance',
}

export default defineNuxtRouteMiddleware((to) => {
  const tab = legacyTabs[to.path.replace(/\/$/, '')]
  if (!tab) return

  return navigateTo({ path: '/keymap', query: { ...to.query, tab }, hash: to.hash }, { replace: true, redirectCode: 301 })
})
