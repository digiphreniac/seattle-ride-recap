<script setup lang="ts">
import { computed } from 'vue'
import type { Bullet } from '../../lib/bullets'
import { formatNumber } from '../../lib/format'
import RouteBullet from './RouteBullet.vue'

export type RankItem = { key: string; label: string; sublabel?: string; count: number; color: string; bullet?: Bullet; bullets?: Bullet[] }

/**
 * For paging: `start` is the rank of the first item minus one (later pages show "#5" etc.), `max`
 * scales the bars to the top item so pages compare, and `rows` keeps a short last page as tall as
 * a full one so nothing below jumps.
 */
const props = defineProps<{ items: RankItem[]; limit?: number; unit?: string; activeKey?: string | null; start?: number; max?: number; rows?: number }>()
const emit = defineEmits<{ select: [key: string] }>()

const shown = computed(() => props.items.slice(0, props.limit ?? 8))
const max = computed(() => props.max ?? Math.max(1, ...shown.value.map((item) => item.count)))
const filler = computed(() => Math.max(0, (props.rows ?? 0) - shown.value.length))
</script>

<!-- A ranked table: optional route bullet, name, a thin bar showing share, and the count. -->
<template>
  <ol class="border-t-2 border-frame">
    <li v-for="(item, i) in shown" :key="item.key" class="border-b border-line">
      <button
        type="button"
        class="grid w-full items-center gap-3 py-2.5 text-left transition-opacity hover:bg-soft"
        :class="[activeKey && activeKey !== item.key ? 'opacity-35' : '', item.bullets?.length ? 'grid-cols-[1fr_auto] pl-1' : 'grid-cols-[auto_1fr_auto]']"
        :aria-pressed="activeKey === item.key"
        @click="emit('select', item.key)"
      >
        <RouteBullet v-if="item.bullet" :bullet="item.bullet" />
        <span v-else-if="!item.bullets?.length" class="ml-1 size-2.5 rounded-full" :style="{ background: item.color }" />
        <span class="min-w-0">
          <span class="block truncate text-[15px] font-semibold"><span v-if="start" class="num mr-1.5 text-muted">#{{ start + i + 1 }}</span>{{ item.label }}</span>
          <span v-if="item.bullets?.length" class="mt-1 flex gap-1">
            <RouteBullet v-for="b in item.bullets" :key="b.text + b.color" :bullet="b" size="sm" />
          </span>
          <span v-else-if="item.sublabel" class="block truncate text-xs text-muted">{{ item.sublabel }}</span>
          <span class="mt-1.5 block h-1 bg-soft">
            <span class="block h-full transition-[width] duration-300" :style="{ width: `${(item.count / max) * 100}%`, background: item.color }" />
          </span>
        </span>
        <span class="narrow num pr-1 text-right text-[22px] leading-none font-extrabold">
          {{ formatNumber(item.count) }}
          <span v-if="unit" class="wide block text-[10px] font-bold tracking-wider text-muted uppercase">{{ unit }}</span>
        </span>
      </button>
    </li>
    <!-- Empty rows the height of a full row (a copy of the first, hidden), so a short last page keeps its height. -->
    <li v-for="n in filler" :key="`filler-${n}`" class="invisible border-b border-transparent" aria-hidden="true">
      <div class="grid items-center gap-3 py-2.5" :class="shown[0]?.bullets?.length ? 'grid-cols-[1fr_auto]' : 'grid-cols-[auto_1fr_auto]'">
        <span class="min-w-0">
          <span class="block text-[15px]">&nbsp;</span>
          <span v-if="shown[0]?.bullets?.length" class="mt-1 flex h-6" />
          <span class="mt-1.5 block h-1" />
        </span>
        <span class="text-[22px] leading-none">&nbsp;<span class="block text-[10px]">&nbsp;</span></span>
      </div>
    </li>
  </ol>
</template>
