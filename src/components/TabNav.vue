<script setup lang="ts">
import { IconChartBar, IconLayoutGrid, IconList, IconPlayerPlay } from '@tabler/icons-vue'
import { TABS, useTab, type TabId } from '../composables/useTab'

defineProps<{ variant: 'top' | 'bottom' }>()
const { tab, go } = useTab()
const icons: Record<TabId, unknown> = { overview: IconLayoutGrid, replay: IconPlayerPlay, patterns: IconChartBar, trips: IconList }
</script>

<template>
  <!-- Desktop: tabs inside the top band, active one underlined in signal yellow. -->
  <nav v-if="variant === 'top'" aria-label="Sections" class="hidden sm:flex">
    <a
      v-for="item in TABS"
      :key="item.id"
      :href="`#/${item.id}`"
      :aria-current="tab === item.id ? 'page' : undefined"
      class="flex items-center border-b-4 px-3.5 pt-1 text-[15px] font-bold transition-colors"
      :class="tab === item.id ? 'border-hi text-band-fg' : 'border-transparent text-band-muted hover:text-band-fg'"
      @click.prevent="go(item.id)"
    >{{ item.label }}</a>
  </nav>
  <!-- Phones: a bottom band within thumb reach. -->
  <nav
    v-else
    aria-label="Sections"
    class="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 bg-band pb-[env(safe-area-inset-bottom)] text-band-fg sm:hidden"
  >
    <a
      v-for="item in TABS"
      :key="item.id"
      :href="`#/${item.id}`"
      :aria-current="tab === item.id ? 'page' : undefined"
      class="flex flex-col items-center gap-1 border-t-4 pt-2 pb-2.5 text-[11px] font-bold"
      :class="tab === item.id ? 'border-hi text-band-fg' : 'border-transparent text-band-muted'"
      @click.prevent="go(item.id)"
    >
      <component :is="icons[item.id]" class="size-5" />
      {{ item.label }}
    </a>
  </nav>
</template>
