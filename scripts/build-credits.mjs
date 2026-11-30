// Writes public/credits.txt: data credits, the agencies' terms, and the license of every library
// shipped to the browser (from each package's own LICENSE file). Runs before every build.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
// Build tools that don't end up in the page.
const BUILD_ONLY = new Set(['@tailwindcss/vite'])

const header = `Seattle Ride Recap: credits and licenses
========================================

Not affiliated with, endorsed by, or sponsored by the ORCA program or any transit agency. The ORCA
name and the agencies' names and logos belong to their owners; agency names appear here only to say
where data comes from, and no agency logos are used.

TRANSIT DATA
------------
Transit scheduling, geographic, and real-time data provided by permission of King County.

Stop, route and schedule data come from the public GTFS feeds of Sound Transit, King County Metro,
Community Transit, Pierce Transit, Everett Transit, Kitsap Transit, Washington State Ferries and
Seattle Center Monorail, provided "AS IS" by those agencies. The data is used under each agency's
terms and may be out of date; check with the agency before you travel.

  Sound Transit, Transit Data Terms of Use:
    https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/transit-data-terms-use
  King County Metro, Transit Data Terms of Use:
    https://kingcounty.gov/en/dept/metro/rider-tools/mobile-and-web-apps#toc-transit-data-terms-use
  Community Transit, Open Data:
    https://www.communitytransit.org/open-data

MAPS
----
Map tiles from OpenFreeMap (https://openfreemap.org). Map data (c) OpenStreetMap contributors,
available under the Open Database License (https://www.openstreetmap.org/copyright).

ICONS
-----
Tabler Icons (https://tabler.io/icons), MIT License; full text below. The "now" target is
Tabler's focus-2 icon and the app mark is its arrow-up-right icon.

LIBRARIES
---------
`

const sections = Object.keys(pkg.dependencies)
  .filter((name) => !BUILD_ONLY.has(name))
  .sort()
  .map((name) => {
    const dir = join(root, 'node_modules', name)
    const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f))
    if (!file) throw new Error(`No license file in ${name}`)
    const text = readFileSync(join(dir, file), 'utf8').trim()
    const home = meta.homepage || (typeof meta.repository === 'string' ? meta.repository : meta.repository?.url) || ''
    return `${'='.repeat(78)}\n${name} ${meta.version} (${meta.license})\n${home}\n${'='.repeat(78)}\n\n${text}\n`
  })

writeFileSync(join(root, 'public', 'credits.txt'), `${header}\n${sections.join('\n')}`)
console.log(`credits.txt: ${sections.length} libraries`)
