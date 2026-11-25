<script setup lang="ts">
import { Play } from '@lucide/vue'
import { Alert, AlertDescription } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Separator } from '~/components/ui/separator'
import { Skeleton } from '~/components/ui/skeleton'
import { Switch } from '~/components/ui/switch'
import { HostOs, type OsProfile, type OsProfileInfo } from '~/lib/protocol/osProfile'

const props = defineProps<{ blocked: boolean }>()
const { session, status } = useKeyboard()
const { layerNames } = useKeymap()
const { t } = useI18n()
const { notify } = useNotify()
const { register } = useCommands()
const busy = ref(false)
const blocked = computed(() => props.blocked || busy.value)
const { pending, change, flushWrites } = useSettingWrites(blocked)
const info = shallowRef<OsProfileInfo | null>(null)
const rows = ref<{ os: HostOs; profile: OsProfile }[] | null>(null)
const readError = ref<string | null>(null)
const id = useId()
const systems = [HostOs.Windows, HostOs.MacOS, HostOs.Linux, HostOs.IOS, HostOs.Unsure]
const profileColumns = '@sm/os-profiles:grid-cols-[minmax(0,1fr)_4rem_4.75rem_minmax(7.5rem,1.5fr)]'
let revision = 0

function osName(os: HostOs) {
  return t(`settings.osProfiles.systems.${os}`)
}

async function load() {
  const request = ++revision
  const client = session.value?.osProfile
  rows.value = null
  info.value = null
  readError.value = null
  if (!client || status.value !== 'connected') return
  try {
    const result = []
    for (const os of systems) {
      if (revision !== request) return
      result.push({ os, profile: await client.getProfile(os) })
    }
    if (revision !== request) return
    const detected = await client.info()
    if (revision !== request) return
    rows.value = result
    info.value = detected
  } catch (error) {
    if (revision === request) readError.value = error instanceof Error ? error.message : String(error)
  }
}

watch([session, status], load, { immediate: true })
onBeforeUnmount(() => { revision++; void flushWrites() })

function write<K extends keyof OsProfile>(os: HostOs, profile: OsProfile, key: K, value: OsProfile[K]) {
  const client = session.value?.osProfile
  if (!client) return
  const config = { ...profile, [key]: value }
  change(String(os), profile, key, value, () => client.setProfile(os, config))
}

function selectLayer(os: HostOs, profile: OsProfile, value: unknown) {
  if (value === 'keep') write(os, profile, 'defaultLayer', null)
  else if (typeof value === 'number' && layerNames.value[value] !== undefined) write(os, profile, 'defaultLayer', value)
}

async function apply() {
  const active = session.value
  const client = active?.osProfile
  if (!client || !rows.value || blocked.value) return
  busy.value = true
  const request = revision
  try {
    await flushWrites()
    if (request !== revision || active !== session.value || status.value !== 'connected') return
    await client.reapply()
    const detected = await client.info()
    if (request === revision && active === session.value) {
      info.value = detected
      notify.success(t(detected.applied ? 'settings.osProfiles.applyDone' : 'settings.osProfiles.noActiveProfile', { os: osName(detected.detectedOs) }))
    }
  } catch (error) {
    if (request === revision && active === session.value) notify.error(t('settings.osProfiles.applyError', { error: error instanceof Error ? error.message : String(error) }))
  } finally {
    busy.value = false
  }
}

register(() => [{
  id: 'settings.apply-os-profile', group: 'actions', label: t('settings.osProfiles.applyCommand'),
  keywords: [t('settings.osProfiles.title'), 'OS', 'Ctrl', 'Cmd'],
  disabled: blocked.value || !rows.value, run: apply,
}])

defineExpose({ busy, flushWrites, load })
</script>

<template>
  <Card role="region" :aria-labelledby="`${id}-heading`">
    <CardHeader>
      <CardTitle><h2 :id="`${id}-heading`">{{ t('settings.osProfiles.title') }}</h2></CardTitle>
      <CardDescription>{{ t('settings.osProfiles.description') }}</CardDescription>
    </CardHeader>
    <CardContent class="@container/os-profiles flex min-w-0 flex-col gap-4">
      <Alert v-if="readError !== null" variant="destructive">
        <AlertDescription>{{ t('settings.osProfiles.readError', { error: readError }) }}</AlertDescription>
      </Alert>
      <Skeleton v-else-if="!rows || !info" role="status" class="h-48" :aria-label="t('settings.osProfiles.loading')" />
      <template v-else>
        <div role="status" class="flex flex-wrap items-center gap-2">
          <span class="text-muted-foreground">{{ t('settings.osProfiles.detected') }}</span>
          <Badge variant="secondary">{{ osName(info.detectedOs) }}</Badge>
          <span class="text-xs text-muted-foreground">{{ t(info.applied ? 'settings.osProfiles.active' : 'settings.osProfiles.inactive') }}</span>
        </div>
        <FieldGroup class="gap-3">
          <div aria-hidden="true" :class="['hidden gap-2 text-xs font-medium text-muted-foreground @sm/os-profiles:grid', profileColumns]">
            <span>{{ t('settings.osProfiles.profile') }}</span>
            <span class="text-center">{{ t('settings.osProfiles.enabled') }}</span>
            <span class="text-center">{{ t('settings.osProfiles.swapShort') }}</span>
            <span>{{ t('settings.osProfiles.defaultLayer') }}</span>
          </div>
          <template v-for="({ os, profile }, index) in rows" :key="os">
            <Separator v-if="index > 0" />
            <FieldSet class="min-w-0 gap-2">
              <FieldLegend variant="label" class="@sm/os-profiles:sr-only">{{ osName(os) }}</FieldLegend>
              <div :class="['grid min-w-0 items-center gap-2', profileColumns]">
                <span aria-hidden="true" class="hidden font-medium @sm/os-profiles:block">{{ osName(os) }}</span>
                <Field orientation="horizontal" class="justify-between @sm/os-profiles:justify-center" :data-disabled="blocked || pending.has(String(os)) || undefined">
                  <FieldLabel :for="`${id}-${os}-enabled`" class="@sm/os-profiles:sr-only">{{ t('settings.osProfiles.enabled') }}</FieldLabel>
                  <Switch
                    :id="`${id}-${os}-enabled`" :model-value="profile.enabled" :disabled="blocked || pending.has(String(os))"
                    :aria-label="t('settings.osProfiles.enabled')"
                    @update:model-value="write(os, profile, 'enabled', $event)"
                  />
                </Field>
                <Field orientation="horizontal" class="justify-between @sm/os-profiles:justify-center" :data-disabled="blocked || pending.has(String(os)) || undefined">
                  <FieldLabel :for="`${id}-${os}-swap`" class="@sm/os-profiles:sr-only">{{ t('settings.osProfiles.swapCtrlGui') }}</FieldLabel>
                  <Switch
                    :id="`${id}-${os}-swap`" :model-value="profile.swapCtrlGui" :disabled="blocked || pending.has(String(os))"
                    :aria-label="t('settings.osProfiles.swapCtrlGui')"
                    @update:model-value="write(os, profile, 'swapCtrlGui', $event)"
                  />
                </Field>
                <Field :data-disabled="blocked || pending.has(String(os)) || undefined">
                  <FieldLabel :id="`${id}-${os}-layer-label`" :for="`${id}-${os}-layer`" class="@sm/os-profiles:sr-only">{{ t('settings.osProfiles.defaultLayer') }}</FieldLabel>
                  <Select
                    :model-value="profile.defaultLayer ?? 'keep'" :disabled="blocked || pending.has(String(os))"
                    @update:model-value="selectLayer(os, profile, $event)"
                  >
                    <SelectTrigger :id="`${id}-${os}-layer`" :aria-labelledby="`${id}-${os}-layer-label`" class="w-full min-w-0">
                      <SelectValue>
                        <template v-if="profile.defaultLayer === null">{{ t('settings.osProfiles.keepLayer') }}</template>
                        <template v-else-if="layerNames[profile.defaultLayer] !== undefined">
                          <span class="font-mono">{{ profile.defaultLayer }}</span> {{ layerNames[profile.defaultLayer] }}
                        </template>
                        <template v-else>{{ t('settings.osProfiles.unlistedLayer', { index: profile.defaultLayer }) }}</template>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="keep">{{ t('settings.osProfiles.keepLayer') }}</SelectItem>
                        <SelectItem v-for="(name, layer) in layerNames" :key="layer" :value="layer">
                          <span class="font-mono">{{ layer }}</span> {{ name }}
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            </FieldSet>
          </template>
        </FieldGroup>
      </template>
    </CardContent>
    <CardFooter v-if="rows" class="flex flex-wrap items-center gap-3">
      <Button type="button" :disabled="blocked" @click="apply">
        <Play data-icon="inline-start" aria-hidden="true" />
        {{ t('settings.osProfiles.apply') }}
      </Button>
      <p class="text-sm text-muted-foreground">{{ t('settings.osProfiles.applyDescription') }}</p>
    </CardFooter>
  </Card>
</template>
