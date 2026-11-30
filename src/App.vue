<script setup lang="ts">
import { IconBrandGithub } from '@tabler/icons-vue'
import { defineAsyncComponent, onMounted } from 'vue'
import AppHeader from './components/AppHeader.vue'
import DropOverlay from './components/DropOverlay.vue'
import LandingView from './components/LandingView.vue'
import SampleBar from './components/SampleBar.vue'
import TabNav from './components/TabNav.vue'
import { useTab } from './composables/useTab'
import { useSession } from './stores/session'

const session = useSession()
const { tab } = useTab()

// The views pull in the map and chart libraries, so they load only once there's a file to show.
const views = {
  overview: defineAsyncComponent(() => import('./views/OverviewView.vue')),
  replay: defineAsyncComponent(() => import('./views/ReplayView.vue')),
  patterns: defineAsyncComponent(() => import('./views/PatternsView.vue')),
  trips: defineAsyncComponent(() => import('./views/TripsView.vue')),
}

onMounted(() => session.init())
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <AppHeader />
    <LandingView v-if="!session.hasData" />
    <template v-else>
      <SampleBar />
      <p v-if="session.error" role="alert" class="mx-auto mt-4 w-[calc(100%-2rem)] max-w-6xl border-l-4 border-warn bg-soft px-4 py-3 text-sm sm:w-[calc(100%-3rem)]">
        {{ session.error }}
      </p>
      <main class="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-28 sm:px-6 sm:pb-14">
        <!-- Every card switched off: say so (rather than looking like the data vanished). -->
        <div v-if="session.allExcluded" class="border-2 border-frame p-6 sm:p-8">
          <h1 class="wide text-2xl font-extrabold">All your cards are switched off.</h1>
          <p class="mt-2 text-muted">Their files are still saved in this browser. Switch a card back on to see its rides.</p>
          <button type="button" class="btn-primary mt-5" @click="session.cards.forEach((card) => session.setCardIncluded(card.key, true))">Switch them all back on</button>
        </div>
        <KeepAlive v-else>
          <component :is="views[tab]" />
        </KeepAlive>
      </main>
      <TabNav variant="bottom" />
    </template>
    <footer class="border-t-2 border-frame">
      <div class="mx-auto flex max-w-6xl flex-col gap-2 px-4 pt-4 pb-24 text-xs text-muted sm:flex-row sm:items-start sm:justify-between sm:gap-8 sm:px-6 sm:pb-6">
        <div class="max-w-2xl space-y-1">
          <p>Not affiliated with ORCA or any transit agency.</p>
          <p>Transit scheduling, geographic, and real-time data provided by permission of King County.</p>
          <p>
            Stop and route data from the public GTFS feeds of Sound Transit, King County Metro, Community Transit, Pierce Transit, Everett Transit,
            Kitsap Transit, Washington State Ferries and Seattle Center Monorail, provided as is. Icons by
            <a href="https://tabler.io/icons" class="underline underline-offset-2">Tabler</a>.
            <a href="/credits.txt" class="font-semibold text-fg underline underline-offset-2">Credits and licenses</a>
          </p>
        </div>
        <div class="shrink-0 space-y-1">
          <p>Made by <a href="https://digiphreniac.net" class="font-semibold text-fg underline underline-offset-2">digiphreniac</a></p>
          <p>
            <a href="https://github.com/digiphreniac/seattle-ride-recap" class="inline-flex items-center gap-1 font-semibold text-fg underline underline-offset-2"><IconBrandGithub class="size-4" aria-hidden="true" />Source code</a>
            (MIT)
          </p>
        </div>
      </div>
    </footer>
    <DropOverlay v-if="session.hasData" />
  </div>
</template>
