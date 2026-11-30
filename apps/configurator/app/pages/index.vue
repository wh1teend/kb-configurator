<script setup lang="ts">
import { CircleXIcon, InfoIcon, TriangleAlertIcon } from '@lucide/vue'
import AppHalfHardwareControls from '~/components/app/AppHalfHardwareControls.vue'
import { Alert, AlertDescription, AlertTitle } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from '~/components/ui/field'
import { Switch } from '~/components/ui/switch'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Separator } from '~/components/ui/separator'
import { Spinner } from '~/components/ui/spinner'
import { MODELS, type HardwareConfig, type ModelId } from '~/lib/keyboards'

definePageMeta({ layout: 'connect' })

const { t } = useI18n()
const { status, error, needsCustomDefinition, webHidAvailable, connect, reconnect, connectDemo } = useKeyboard()
const route = useRoute()
const router = useRouter()
const opening = ref(false)
const actionError = ref<string>()
const noGrant = ref(false)
const connectionError = computed(() => noGrant.value ? t('connect.noGrant') : actionError.value ?? error.value)
const families = (['Charybdis', 'Dilemma'] as const).map(label => ({
  label, models: MODELS.filter(item => item.family === label),
}))
const modelId = ref<ModelId>('charybdis-3x6')
const model = computed(() => MODELS.find(item => item.id === modelId.value)!)
const hardware = shallowRef<HardwareConfig>(model.value.stock)
const argos = ref(true)
watch(model, (board) => { hardware.value = board.stock }, { flush: 'sync' })

watch(status, (value) => {
  if (value !== 'connected') return
  const next = route.query.next
  const resolved = typeof next === 'string' && /^\/keymap(?:[?#]|$)/.test(next) ? router.resolve(next) : undefined
  const destination = resolved?.path === '/keymap' ? { path: '/keymap', query: resolved.query, hash: resolved.hash } : '/keymap'
  void router.replace(destination)
}, { immediate: true })

async function run(action: () => Promise<void>, reopening = false) {
  if (opening.value) return
  opening.value = true
  actionError.value = undefined
  noGrant.value = false
  try {
    await action()
    noGrant.value = reopening && status.value === 'disconnected'
  } catch (cause) {
    // Closing the device chooser is not a failed connection.
    if (cause instanceof DOMException && cause.name === 'NotFoundError') return
    actionError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    opening.value = false
  }
}
</script>

<template>
  <section class="grid min-h-dvh place-items-center px-4 py-20" aria-labelledby="connect-title">
    <div class="flex w-full max-w-md flex-col gap-4">
      <div class="flex flex-col items-center pb-2 text-center">
        <p class="text-xl leading-tight font-bold">wh1teend</p>
        <p class="text-sm text-muted-foreground">{{ t('shell.configurator') }}</p>
      </div>
      <Card>
        <CardHeader class="text-center">
          <CardTitle><h1 id="connect-title" class="text-lg text-balance">{{ t('connect.title') }}</h1></CardTitle>
          <CardDescription class="text-pretty">{{ t('connect.description') }}</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <Alert v-if="!webHidAvailable">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertTitle>{{ t('connect.webHidTitle') }}</AlertTitle>
            <AlertDescription>{{ t('connect.webHidMessage') }}</AlertDescription>
          </Alert>
          <Alert v-if="connectionError" variant="destructive">
            <CircleXIcon aria-hidden="true" />
            <AlertTitle>{{ t('connect.errorTitle') }}</AlertTitle>
            <AlertDescription class="wrap-anywhere">
              <p>{{ connectionError }}</p>
              <NuxtLink v-if="needsCustomDefinition && !actionError && !noGrant" to="/design" class="font-medium underline underline-offset-4">
                {{ t('connect.customDefinition') }}
              </NuxtLink>
            </AlertDescription>
          </Alert>

          <div class="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <Button type="button" class="min-[420px]:col-span-2" :disabled="!webHidAvailable || opening" @click="run(connect)">
              {{ t('connect.connect') }}
            </Button>
            <Button type="button" variant="outline" :disabled="!webHidAvailable || opening" @click="run(reconnect, true)">
              {{ t('connect.reopen') }}
            </Button>
            <Button variant="outline" as-child>
              <NuxtLink to="/apps">{{ t('connect.apps') }}</NuxtLink>
            </Button>
            <Button variant="outline" as-child class="min-[420px]:col-span-2">
              <NuxtLink to="/firmware">{{ t('firmware.title') }}</NuxtLink>
            </Button>
          </div>
          <Separator />

          <form @submit.prevent="run(() => connectDemo(modelId, hardware, { argos }))">
            <FieldSet :disabled="opening" class="gap-3">
              <FieldLegend class="w-full text-center">{{ t('connect.tryExample') }}</FieldLegend>
              <FieldGroup class="gap-3">
                <Field class="gap-1.5">
                  <FieldLabel for="example-model">{{ t('common.model') }}</FieldLabel>
                  <Select v-model="modelId" :disabled="opening">
                    <SelectTrigger id="example-model" class="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectGroup v-for="family in families" :key="family.label">
                        <SelectLabel>{{ family.label }}</SelectLabel>
                        <SelectItem v-for="item in family.models" :key="item.id" :value="item.id">{{ item.label }}</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <AppHalfHardwareControls v-model="hardware" :board="model" :disabled="opening" />
                <FieldLabel for="example-argos">
                  <Field orientation="horizontal" class="items-center has-[>[data-slot=field-content]]:items-center" :data-disabled="opening || undefined">
                    <FieldContent class="min-w-0">
                      <FieldTitle>{{ t('connect.argos') }}</FieldTitle>
                      <FieldDescription class="truncate">{{ t('connect.argosHint') }}</FieldDescription>
                    </FieldContent>
                    <Switch id="example-argos" v-model="argos" :disabled="opening" />
                  </Field>
                </FieldLabel>
                <Button type="submit" variant="secondary" class="w-full" :disabled="opening">
                  {{ t('connect.loadExample') }}
                </Button>
              </FieldGroup>
            </FieldSet>
          </form>
          <i18n-t keypath="connect.otherKeyboard" tag="p" scope="global" class="text-center text-sm text-pretty text-muted-foreground">
            <template #design>
              <NuxtLink to="/design" class="font-medium text-foreground underline underline-offset-4">{{ t('connect.design') }}</NuxtLink>
            </template>
          </i18n-t>
        </CardContent>
      </Card>

      <p class="flex items-center justify-center gap-2 text-center text-sm text-muted-foreground" role="status">
        <Spinner v-if="opening" aria-hidden="true" />
        {{ t(opening ? 'connect.opening' : 'connect.disconnected') }}
      </p>

      <Alert class="border-amber-500/40 bg-amber-500/10 text-amber-200 *:[svg]:text-amber-400">
        <InfoIcon aria-hidden="true" />
        <AlertDescription class="font-medium text-amber-200">{{ t('shell.unofficial') }}</AlertDescription>
      </Alert>
    </div>
  </section>
</template>
