<script setup lang="ts">
import { Button } from '~/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'

const props = defineProps<{ compact?: boolean }>()
const { locale, locales, setLocale, t } = useI18n()

function changeLanguage(value: unknown) {
  if ((value === 'en' || value === 'ru') && value !== locale.value) void setLocale(value)
}
</script>

<template>
  <DropdownMenu v-if="props.compact">
    <DropdownMenuTrigger as-child>
      <Button type="button" variant="ghost" size="icon" :aria-label="t('common.language')">
        {{ locale.toUpperCase() }}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="right" align="end">
      <DropdownMenuRadioGroup :model-value="locale" @update:model-value="changeLanguage">
        <DropdownMenuRadioItem v-for="language in locales" :key="language.code" :value="language.code" :lang="language.code">
          {{ language.name }}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
  <ToggleGroup
    v-else
    type="single"
    variant="outline"
    size="sm"
    :model-value="locale"
    :aria-label="t('common.language')"
    @update:model-value="changeLanguage"
  >
    <ToggleGroupItem
      v-for="language in locales"
      :key="language.code"
      :value="language.code"
      :lang="language.code"
      :aria-label="language.name"
    >
      {{ language.code.toUpperCase() }}
    </ToggleGroupItem>
  </ToggleGroup>
</template>
