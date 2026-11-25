<script setup lang="ts">
import { useTimeoutPoll } from '@vueuse/core'
import { Button } from '~/components/ui/button'
import { Progress } from '~/components/ui/progress'
import type { SplitCloneStatus } from '~/lib/protocol/via'

// Signed firmware passes itself from the USB half to the other half over the cable (split clone).
const props = defineProps<{ paused: boolean }>()
const { t, n } = useI18n()
const { session, status } = useKeyboard()
const clone = shallowRef<SplitCloneStatus | null>(null)
const retrying = ref(false)
const retryError = shallowRef<unknown>()
const percent = computed(() => clone.value?.total ? Math.floor(clone.value.sent / clone.value.total * 100) : 0)
const message = computed(() => {
  const state = clone.value
  if (!state) return ''
  if (state.result === 'running') {
    if (state.phase === 'start' || state.phase === 'probe') return t('firmware.splitClone.probe')
    if (state.phase === 'begin' || state.phase === 'erase') return t('firmware.splitClone.prepare')
    if (state.phase === 'send') return t('firmware.splitClone.send', { percent: n(percent.value) })
    return t('firmware.splitClone.install')
  }
  if (state.result === 'done') return t('firmware.splitClone.done', { version: n(state.ownVersion) })
  if (state.result === 'failed') return t('firmware.splitClone.failed')
  return state.peerVersion ? t('firmware.splitClone.current', { version: n(state.peerVersion) }) : t('firmware.splitClone.absent')
})

async function refresh() {
  const current = session.value
  if (!current || status.value !== 'connected' || !current.info.bkboot) {
    clone.value = null
    pause()
    return
  }
  // A signed update reboots the keyboard; reading then would only fail.
  if (props.paused) return
  try {
    clone.value = await current.via.getSplitCloneStatus()
  } catch {
    return // transient; the next poll retries
  }
  // The result only changes again after a restart or a new connection.
  if (clone.value?.result !== 'running') pause()
}

const { pause, resume } = useTimeoutPoll(refresh, 1000, { immediate: false })

watch([session, status], () => {
  clone.value = null
  retryError.value = undefined
  resume()
}, { immediate: true })

async function retry() {
  const current = session.value
  if (!current || retrying.value) return
  retrying.value = true
  retryError.value = undefined
  try {
    await current.via.restartSplitClone()
    resume()
  } catch (error) {
    retryError.value = error
  } finally {
    retrying.value = false
  }
}
</script>

<template>
  <div v-if="clone" class="flex flex-col gap-2">
    <p class="text-sm font-medium">{{ t('firmware.splitClone.title') }}</p>
    <p class="text-sm text-pretty text-muted-foreground tabular-nums" aria-live="polite">{{ message }}</p>
    <Progress v-if="clone.result === 'running' && clone.phase === 'send'" :model-value="percent" :aria-label="t('firmware.splitClone.progressLabel')" />
    <Button v-if="clone.result === 'failed'" type="button" variant="outline" class="self-start" :disabled="paused || retrying" @click="retry">
      {{ t('firmware.splitClone.retry') }}
    </Button>
    <p v-if="retryError" class="text-sm text-destructive wrap-anywhere" role="alert">
      {{ t('firmware.splitClone.retryError', { detail: retryError instanceof Error ? retryError.message : String(retryError) }) }}
    </p>
  </div>
</template>
