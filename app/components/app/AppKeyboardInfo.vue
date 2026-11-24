<script setup lang="ts">
import { ChevronDownIcon, KeyboardIcon, TriangleAlertIcon } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '~/components/ui/popover'
import { Separator } from '~/components/ui/separator'
import AppHalfHardwareControls from './AppHalfHardwareControls.vue'
import { encoderSharesPointerSpot, hardwareKey, type HardwareConfig } from '~/lib/keyboards'
import { cn } from '~/lib/utils'

defineProps<{ collapsed: boolean }>()
const { t } = useI18n()
const {
  session, modelName, demo, status, handedness, handednessKnown, definitionSource,
  model, hardware, requiredPointer, hardwareNeedsConfirmation, setHardware,
} = useKeyboard()
const firmware = computed(() => session.value && t('shell.info.via', {
  version: session.value.info.viaProtocolVersion,
  argos: t(session.value.info.argos ? 'shell.info.argosDetected' : 'shell.info.argosMissing'),
}))
const pointingSide = computed(() => {
  const config = hardware.value
  if (config && config.left.pointer === 'none' && config.right.pointer === 'none') return
  const half = t(`shell.hardware.${handedness.value}`)
  return handednessKnown.value ? half : t('shell.info.unverified', { half })
})
const draft = shallowRef<HardwareConfig>()
watch(hardware, (value) => { draft.value = value }, { immediate: true })
const changed = computed(() => model.value && hardware.value && draft.value
  && hardwareKey(model.value, hardware.value) !== hardwareKey(model.value, draft.value))
const encoderConflict = computed(() => {
  const info = session.value?.info
  const config = draft.value
  return !!(model.value && encoderSharesPointerSpot(model.value) && info?.encoders && config
    && Number(config.left.encoder) + Number(config.right.encoder) < (info.encoderCount ?? 1))
})

function applyHardware() {
  if (draft.value) setHardware(draft.value)
}
</script>

<template>
  <Popover v-if="session && modelName">
    <PopoverTrigger as-child>
      <Button
        type="button"
        variant="ghost"
        :size="collapsed ? 'icon' : 'default'"
        :class="cn(!collapsed && 'h-auto min-w-0 flex-1 justify-start p-1 text-left whitespace-normal')"
        :aria-label="t('shell.info.label', { model: modelName })"
        :aria-description="demo ? `${firmware} · ${t('common.demo')}` : firmware ?? undefined"
      >
        <KeyboardIcon v-if="collapsed" aria-hidden="true" />
        <template v-else>
          <span class="flex min-w-0 flex-1 flex-col gap-1">
            <span class="text-xs font-semibold">{{ modelName }}</span>
            <span class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span class="text-xs font-normal text-muted-foreground">{{ firmware }}</span>
              <Badge v-if="demo" variant="secondary">{{ t('common.demo') }}</Badge>
            </span>
          </span>
          <ChevronDownIcon v-if="!demo" data-icon="inline-end" aria-hidden="true" />
        </template>
      </Button>
    </PopoverTrigger>
    <PopoverContent side="right" align="start" :side-offset="12" class="flex max-h-[var(--reka-popover-content-available-height)] w-96 max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-auto">
      <PopoverTitle>{{ t('shell.info.title') }}</PopoverTitle>
      <dl class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm tabular-nums">
        <dt class="text-muted-foreground">{{ t('common.model') }}</dt>
        <dd class="font-semibold wrap-anywhere">{{ modelName }}</dd>
        <dt v-if="pointingSide" class="text-muted-foreground">{{ t('shell.info.pointingSide') }}</dt>
        <dd v-if="pointingSide">{{ pointingSide }}</dd>
        <dt class="text-muted-foreground">{{ t('shell.info.protocol') }}</dt>
        <dd>{{ session.info.viaProtocolVersion }}</dd>
        <dt class="text-muted-foreground">{{ t('shell.info.layerCount') }}</dt>
        <dd>{{ session.info.layerCount }}</dd>
        <dt class="text-muted-foreground">{{ t('shell.info.encoderSlots') }}</dt>
        <dd>{{ session.info.encoderCount ?? t('shell.info.unknownCount') }}</dd>
        <dt class="text-muted-foreground">{{ t('shell.info.argosProtocol') }}</dt>
        <dd>{{ session.info.argos ? `0x${session.info.argos.protocolVersion.toString(16).padStart(3, '0').toUpperCase()}` : t('shell.info.argosMissing') }}</dd>
        <dt class="text-muted-foreground">{{ t('shell.info.pointing') }}</dt>
        <dd>{{ t(session.pointer ? 'shell.info.supported' : 'shell.info.notDetected') }}</dd>
        <dt class="text-muted-foreground">{{ t('shell.info.definition') }}</dt>
        <dd>{{ t(definitionSource === 'custom' ? 'shell.info.custom' : 'shell.info.builtIn') }}</dd>
      </dl>
      <template v-if="model && draft">
        <Separator />
        <form class="flex flex-col gap-3" @submit.prevent="applyHardware">
          <h3 class="text-sm font-semibold">{{ t('shell.info.hardware') }}</h3>
          <AppHalfHardwareControls
            v-model="draft"
            :board="model"
            :disabled="demo || status !== 'connected'"
            :encoder-count="session.info.encoderCount"
            :encoder-detected="session.info.encoders"
            :required-pointer="requiredPointer"
          />
          <Alert v-if="!demo && encoderConflict">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>{{ t('shell.info.encoderConflict') }}</AlertDescription>
          </Alert>
          <p v-else-if="!demo && session.info.encoders && session.info.encoderCount === undefined" class="text-xs text-muted-foreground">
            {{ t('shell.info.unknownEncoder') }}
          </p>
          <p v-else-if="!demo && session.info.encoderCount === 1" class="text-xs text-muted-foreground">
            {{ t('shell.info.singleEncoder') }}
          </p>
          <p v-if="!demo && hardwareNeedsConfirmation" class="text-xs text-muted-foreground">
            {{ t('shell.info.confirmTouchpad') }}
          </p>
          <p v-if="!demo && definitionSource === 'custom'" class="text-xs text-muted-foreground">
            {{ t('shell.info.customLayout') }}
          </p>
          <Button v-if="!demo" type="submit" size="sm" :disabled="status !== 'connected' || (!changed && !hardwareNeedsConfirmation)">
            {{ t('shell.info.apply') }}
          </Button>
        </form>
      </template>
    </PopoverContent>
  </Popover>
</template>
