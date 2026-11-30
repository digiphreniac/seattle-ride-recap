<script setup lang="ts">
import { IconFileText } from '@tabler/icons-vue'
import { computed, ref } from 'vue'
import { formatDateKey } from '../lib/format'
import { useSession } from '../stores/session'
import BrandMark from './BrandMark.vue'
import FilesDialog from './FilesDialog.vue'
import FilterBar from './FilterBar.vue'
import TabNav from './TabNav.vue'

const session = useSession()
const filesOpen = ref(false)

const fileLabel = computed(() => {
  const cards = session.cards
  if (cards.length > 1) {
    const on = cards.filter((card) => card.included).length
    return on === cards.length ? `${cards.length} cards` : `${on} of ${cards.length} cards`
  }
  const card = cards[0]
  if (!card) return ''
  if (card.isSample) return 'Sample data'
  return card.cardNumber ? `Card ···· ${card.cardNumber.slice(-4)}` : card.files.length > 1 ? `${card.files.length} files` : card.files[0].name
})
</script>

<!-- Two sign bands: the top one names the app and the sections, the second holds the date filters. -->
<template>
  <header class="sticky top-0 z-30">
    <div class="bg-band text-band-fg">
      <div class="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <a href="#/overview" class="flex items-center gap-3" aria-label="Seattle Ride Recap home">
          <BrandMark />
          <span class="wide text-[17px] font-extrabold tracking-tight whitespace-nowrap sm:text-[19px]">Seattle Ride Recap</span>
        </a>
        <TabNav v-if="session.hasData" variant="top" class="ml-4 self-stretch" />
        <div class="ml-auto flex items-center gap-1">
          <button
            v-if="session.hasData"
            type="button"
            class="btn px-3 text-band-muted hover:text-band-fg"
            :aria-label="`Your files: ${fileLabel}`"
            @click="filesOpen = true"
          >
            <IconFileText class="size-4" />
            <span class="hidden max-w-32 truncate sm:inline">{{ fileLabel }}</span>
          </button>
        </div>
      </div>
    </div>
    <div v-if="session.hasData" class="bg-band-2 text-band-fg">
      <div class="mx-auto flex min-h-12 max-w-6xl items-center gap-3 px-4 py-1.5 sm:px-6">
        <FilterBar class="min-w-0 flex-1" />
        <span class="hidden shrink-0 text-[13px] text-band-muted lg:block">{{ formatDateKey(session.startDate) }} – {{ formatDateKey(session.endDate) }}</span>
      </div>
    </div>
    <FilesDialog v-model:open="filesOpen" />
  </header>
</template>
