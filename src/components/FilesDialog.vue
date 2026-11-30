<script setup lang="ts">
import { IconCreditCard, IconFileText, IconPlus, IconTrash, IconX } from '@tabler/icons-vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, SwitchRoot, SwitchThumb } from 'reka-ui'
import { computed, ref } from 'vue'
import { formatDateTime, plural } from '../lib/format'
import { formatCardNumber } from '../lib/orca/parse'
import { useSession, type CardGroup } from '../stores/session'

const open = defineModel<boolean>('open', { required: true })
const session = useSession()
const input = ref<HTMLInputElement | null>(null)
const confirmingDelete = ref(false)
/** The card whose "forget" is waiting for a yes. */
const forgetting = ref<string | null>(null)

const cardTitle = (card: CardGroup) => (card.isSample ? 'Sample data' : card.cardNumber ? `Card ${formatCardNumber(card.cardNumber)}` : 'Card number unknown')
/** Switches only make sense with more than one card of your own. */
const canSwitch = computed(() => session.cards.filter((card) => !card.isSample).length > 1)

async function forget(key: string) {
  await session.forgetCard(key)
  forgetting.value = null
}

async function onPick(event: Event) {
  const target = event.target as HTMLInputElement
  if (target.files?.length) await session.addFiles(target.files)
  target.value = ''
}

async function close(forget: boolean) {
  await session.closeAll(forget)
  confirmingDelete.value = false
  open.value = false
}
</script>

<template>
  <DialogRoot v-model:open="open" @update:open="(confirmingDelete = false), (forgetting = null)">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-black/50" />
      <DialogContent class="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md bg-bg text-fg sm:top-24 sm:bottom-auto">
        <div class="flex items-start justify-between gap-4 bg-band px-5 py-4 text-band-fg">
          <div>
            <DialogTitle class="wide text-lg font-extrabold">Your files</DialogTitle>
            <DialogDescription class="mt-0.5 text-sm text-band-muted">Saved in this browser only. Nothing is uploaded.</DialogDescription>
          </div>
          <DialogClose class="btn size-8 p-0 text-band-muted hover:text-band-fg" aria-label="Close"><IconX class="size-5" /></DialogClose>
        </div>

        <div class="border-2 border-t-0 border-frame p-5">
          <!-- One row per card: switch it off to leave its rides out (it stays saved), or forget it. -->
          <ul class="border-t-2 border-frame">
            <li v-for="card in session.cards" :key="card.key" class="border-b border-line py-3">
              <div class="flex items-center gap-3" :class="card.included ? '' : 'opacity-60'">
                <IconCreditCard class="size-5 shrink-0 text-muted" />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-bold">{{ cardTitle(card) }}</p>
                  <p class="text-xs text-muted">
                    {{ plural(card.rows, 'transaction') }}<template v-if="card.files.length > 1"> · {{ card.files.length }} files</template><template v-if="!card.included"> · switched off</template>
                  </p>
                </div>
                <SwitchRoot
                  v-if="canSwitch && !card.isSample"
                  :model-value="card.included"
                  :aria-label="`Include ${cardTitle(card)}`"
                  class="relative h-6 w-11 shrink-0 cursor-pointer rounded-full bg-line transition-colors data-[state=checked]:bg-fg"
                  @update:model-value="(on: boolean) => session.setCardIncluded(card.key, on)"
                >
                  <SwitchThumb class="block size-5 translate-x-0.5 rounded-full bg-bg transition-transform data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-hi" />
                </SwitchRoot>
                <button type="button" class="btn-ghost size-8 shrink-0 p-0" :aria-label="card.isSample ? 'Close the sample' : `Forget ${cardTitle(card)}`" :title="card.isSample ? 'Close the sample' : 'Forget this card'" @click="card.isSample ? forget(card.key) : (forgetting = card.key)">
                  <IconTrash v-if="!card.isSample" class="size-4" />
                  <IconX v-else class="size-4" />
                </button>
              </div>
              <ul v-if="card.files.length > 1" class="mt-1.5 ml-8 space-y-0.5">
                <li v-for="file in card.files" :key="file.name" class="flex items-center gap-1.5 text-xs text-muted">
                  <IconFileText class="size-3.5 shrink-0" />
                  <span class="truncate">{{ file.name }} · added {{ formatDateTime(file.loadedAt) }}</span>
                </li>
              </ul>
              <div v-if="forgetting === card.key" class="mt-2.5 bg-hi p-3 text-hi-fg">
                <p class="text-sm font-semibold">Forget {{ cardTitle(card) }}? Its files are removed from this browser; you can download them again from myORCA.</p>
                <div class="mt-2 flex gap-2">
                  <button type="button" class="btn bg-hi-fg px-3 py-1.5 text-sm text-hi" @click="forget(card.key)">Forget</button>
                  <button type="button" class="btn px-3 py-1.5 text-sm hover:bg-black/10" @click="forgetting = null">Cancel</button>
                </div>
              </div>
            </li>
          </ul>
          <p v-if="canSwitch" class="mt-2 text-xs text-muted">Switch a card off to leave its rides out. It stays saved here.</p>

          <input ref="input" type="file" accept=".csv,text/csv" multiple class="hidden" @change="onPick" />
          <!-- Viewing the sample: the main action is switching to your own file (it replaces the sample). -->
          <button v-if="session.isSample" type="button" class="btn-primary mt-4 w-full" @click="input?.click()"><IconPlus class="size-4" /> Use my own file instead</button>
          <button v-else type="button" class="btn-quiet mt-4 w-full" @click="input?.click()"><IconPlus class="size-4" /> Add another file</button>

          <div class="mt-5">
            <template v-if="!confirmingDelete">
              <div class="flex flex-wrap gap-2">
                <button type="button" class="btn-ghost -ml-2" @click="close(false)">Close files</button>
                <button type="button" class="btn-ghost text-warn hover:text-warn" @click="confirmingDelete = true"><IconTrash class="size-4" /> Delete from this browser</button>
              </div>
              <p class="mt-1 text-xs text-muted">Closing keeps your files saved here for next time.</p>
            </template>
            <div v-else class="bg-hi p-4 text-hi-fg">
              <p class="text-sm font-semibold">Delete your saved files from this browser? You can always download them again from myORCA.</p>
              <div class="mt-3 flex gap-2">
                <button type="button" class="btn bg-hi-fg text-hi" @click="close(true)">Delete</button>
                <button type="button" class="btn hover:bg-black/10" @click="confirmingDelete = false">Cancel</button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
