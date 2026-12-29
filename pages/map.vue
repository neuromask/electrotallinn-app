<template>
  <section class="locations">
    <b-form-group  id="map-filter" v-slot="{ ariaDescribedby }">
      <b-form-radio-group v-model="selected" button-variant="primary" :options="$locationTypesIcons" :aria-describedby="ariaDescribedby" @change="filterMarkers($event);" name="radio-btn-stacked" buttons stacked>
        <template #first>
          <b-form-radio value="all">📌</b-form-radio>
        </template>
      </b-form-radio-group>
    </b-form-group>
    <b-button variant="primary" id="cur-position" @click="getUserPos"><b-icon-geo-alt-fill /></b-button>
    <client-only>
      <!-- initMap() is idempotent: called by the `ready` event of l-map -->
      <l-map id="map" ref="etMap" @ready="initMap" :zoom="zoom" :options="mapOptions" :center="center">
        <l-control-attribution :position="attributionPosition" :prefix="attributionPrefix"/>
        <l-control-zoom :position="zoomPosition" />
        <l-control-scale :imperial="imperial" :position="scalePosition" />
        <l-marker v-for="marker in markersAll"
          :key="marker.id"
          :visible="marker.options.visible"
          :draggable="marker.draggable"
          :lat-lng.sync="marker._latlng"
          :icon="marker.options.icon"
        >
          <l-popup :content="marker.options.content" />
          <!--<l-tooltip :content="marker.options.category" />-->
        </l-marker>
        <l-marker :lat-lng="[59.44381, 24.79355]">
          <l-icon
            :icon-size=bigIcon
            :icon-url="require(`~/assets/img/logo/circle-anim.svg`)"
          />
          <l-popup :content="`<div class='text-center'><img src=`+require(`~/assets/img/logo/circle-anim.svg`)+` width='90%' /><h5>ElectroTallinn Base</h5></div>`" />
        </l-marker>
      </l-map>
    </client-only>
    <b-modal ref="modal-report" :title="$t('main.reportTitle')" ok-only centered ok-variant="secondary" :ok-title="$t('action.send')" @ok="handleReportSubmit" >
      <b-form @submit.stop.prevent="handleSubmit">
        <b-form-textarea id="textarea" v-model="report.message" :placeholder="$t('main.reportArea')" rows="3" max-rows="9" ></b-form-textarea>
      </b-form>
    </b-modal>
  </section>
</template>

<script>

import mapStyle from '@/assets/json/mapStyle.json'

// Leaflet does not retry a tile that failed to load (network error, 429/5xx from
// the tile server): the empty square stays on the map until it is moved again.
// Retry such tiles a few times with an increasing delay.
const TILE_RETRIES = 3
const TILE_RETRY_DELAY = 700

// googleMutant is served from our own domain (static/vendor) instead of unpkg.com:
// the CDN is sometimes slow or unavailable, and without the plugin
// `L.gridLayer.googleMutant` does not exist at all.
const GOOGLE_MUTANT_URL = '/vendor/Leaflet.GoogleMutant.js'

export default {
  head() { return { 
    title: this.$t("nav.map"),
      meta: [
        { hid: 'description', name: 'description', content: 'Map showing the locations of outlets for charging, repair in accessible places.' },
      ]
    } 
  },
  name: 'Map',
  layout: 'empty',
  props: {},
  data () {
    return {
      url: '',
      asd: require('~/assets/img/logo/circle-anim.svg'),
      attribution:
        '&copy; <a target="_blank" href="http://osm.org/copyright">OpenStreetMap</a> contributors',
      zoom: 13,
      center: [59.434685, 24.80748],
      map: null,
      selected: 'all',
      markersAll: [],
      bigIcon: [64, 64],
      mapOptions: {
        zoomSnap: 0.5,
        zoomControl: false,
        attributionControl: false
      },
      imperial: false,
      scalePosition: 'bottomleft',
      zoomPosition: 'bottomright',
      attributionPosition: 'bottomright',
      layersPosition: 'topright',
      attributionPrefix: 'ElectroTallinn Map',
      report: {},
      mapInitialized: false,
      baseLayers: null,
      layersControl: null,
      defaultLayer: null,
      userChangedBaseLayer: false
    }
  },
  mounted () {
    window.handleReport = this.handleReport;
    window.addEventListener('resize', this.handleResize);
    // safety net: initMap() is idempotent and is normally called by l-map's `ready`
    this.$nextTick(() => this.initMap());
  },
  beforeDestroy () {
    window.removeEventListener('resize', this.handleResize);
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    if (this.layersControl) this.layersControl.remove();
  },
  methods: {
    handleReport (locationId) {
      this.report = {
        locationId: locationId,
        message: ""
      }
      this.$refs['modal-report'].show()
    },
    async handleReportSubmit() {
        await this.$axios.post(this.$config.apiUrl + '/locations/report', this.report)
        this.$refs['modal-report'].hide()
    },
    filterMarkers (category) {
      for (var i = 0; i < this.markersAll.length; i++) {
        var marker = this.markersAll[i];
        if (marker.options.category == category) marker.options.visible = true;
        else if (category == "all") marker.options.visible = true;
        else marker.options.visible = false;
      }
    },
    // Called by the `ready` event of l-map (and safe to call again).
    initMap () {
      if (this.mapInitialized) return;

      const mapComponent = this.$refs.etMap;
      if (!mapComponent || !mapComponent.mapObject) {
        // l-map is rendered inside <client-only> and can appear a bit later
        this.mapInitAttempts = (this.mapInitAttempts || 0) + 1;
        if (this.mapInitAttempts <= 20) {
          setTimeout(() => this.initMap(), 100);
        } else {
          console.error('[map] l-map is not ready, map is not initialized');
        }
        return;
      }

      this.map = mapComponent.mapObject;
      this.mapInitialized = true;

      // OSM-based layers are available immediately: the map must stay usable
      // even if the Google Maps scripts are slow, blocked or over quota.
      this.baseLayers = {
        "OpenStreetMap": this.createTileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a target="_blank" href="http://osm.org/copyright">OpenStreetMap</a> contributors' }),
        "CyclOSM": this.createTileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', { attribution: 'Data: &copy; <a href="http://www.openstreetmap.org/copyright">OSM</a> | Style: &copy; <a href="https://www.cyclosm.org/">CyclOSM</a>' }),
        "OpenCycleMap": this.createTileLayer('https://tile.thunderforest.com/cycle/{z}/{x}/{y}.png?apikey=ab33ec8d18874ee9b2f66b18513a1cc3', { attribution: 'Data: &copy; <a href="http://www.openstreetmap.org/copyright">OSM</a> | Style: &copy; <a href="https://www.opencyclemap.org/">OCM</a>' })
      };

      this.defaultLayer = this.baseLayers["OpenStreetMap"];
      this.map.addLayer(this.defaultLayer);
      this.map.on('baselayerchange', (e) => {
        this.userChangedBaseLayer = true;
        this.defaultLayer = e.layer;
      });

      this.refreshLayersControl();
      this.loadMarkers();

      // Google layers are attached as soon as both scripts are loaded;
      // ET⚡️Map becomes the default base layer unless the user has already
      // switched to another layer manually.
      this.loadGoogleLayers().then((googleLayers) => {
        if (googleLayers) this.addGoogleLayers(googleLayers);
      });
    },
    async loadGoogleLayers () {
      const googleKey = this.$config.googleKey;
      if (!googleKey) {
        console.warn('[map] GOOGLE_KEY is not configured, Google layers are disabled');
        return null;
      }

      try {
        await Promise.all([
          this.loadScript(GOOGLE_MUTANT_URL),
          this.loadScript(`https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(googleKey)}`)
        ]);
      } catch (error) {
        console.warn('[map] Google Maps scripts failed to load, using OpenStreetMap only', error);
        return null;
      }

      if (!window.google || !window.google.maps || !L.gridLayer || typeof L.gridLayer.googleMutant !== 'function') {
        console.warn('[map] Google Maps API is unavailable, using OpenStreetMap only');
        return null;
      }

      try {
        // for ggl maps valid values are 'roadmap', 'satellite', 'terrain' and 'hybrid'
        return {
          "ET⚡️Map": new L.gridLayer.googleMutant({ type: "roadmap", styles: mapStyle }),
          "Google Road": new L.gridLayer.googleMutant({ type: "roadmap" }),
          "Google Hybrid": new L.gridLayer.googleMutant({ type: "hybrid" })
        };
      } catch (error) {
        console.warn('[map] failed to create Google layers, using OpenStreetMap only', error);
        return null;
      }
    },
    addGoogleLayers (googleLayers) {
      if (!this.map || !this.baseLayers) return;

      // keep the original order of the layers menu: Google layers go first
      this.baseLayers = Object.assign({}, googleLayers, this.baseLayers);
      this.refreshLayersControl();

      if (this.userChangedBaseLayer || !this.defaultLayer) return;

      const etMap = googleLayers["ET⚡️Map"];
      if (this.defaultLayer !== etMap) {
        this.map.removeLayer(this.defaultLayer);
        this.defaultLayer = etMap;
        this.map.addLayer(etMap);
      }
    },
    refreshLayersControl () {
      if (this.layersControl) this.layersControl.remove();
      this.layersControl = L.control.layers(this.baseLayers, null, { collapsed: true }).addTo(this.map);
    },
    // Loads a script once (reused for repeated calls) and retries once on failure
    loadScript (url) {
      if (!this.scriptPromises) this.scriptPromises = {};
      if (!this.scriptPromises[url]) {
        this.scriptPromises[url] = new Promise((resolve, reject) => {
          const attempt = (tryNumber) => {
            this.$loadScript(url)
              .then(resolve)
              .catch((error) => {
                // a failed <script> tag stays in the DOM: remove it before retrying
                this.$unloadScript(url).catch(() => {});
                if (tryNumber < 2) {
                  setTimeout(() => attempt(tryNumber + 1), 1000);
                } else {
                  reject(error);
                }
              });
          };
          attempt(1);
        });
      }
      return this.scriptPromises[url];
    },
    loadMarkers () {
      const apiUrl = this.$config.apiUrl

      this.$axios
        .get(apiUrl + '/locations')
        .then((response) => {
          for (const location of response.data) {
            let iconOptions = {
              iconUrl: this.$locationIcons[location.type],
              iconSize: [32, 32]
            }
            const markerIcon = L.icon(iconOptions);
            let dateCreated = new Date(location.dateCreated).toLocaleDateString(this.$i18n.locale, { year:"numeric", month:"short", day: 'numeric' });
            let markerOptions = {
              title: location.title,
              clickable: true,
              draggable: false,
              visible: true,
              icon: markerIcon,
              category: location.type,
              riseOnHover: true,
              position: [location.lat, location.lng],
              content: 
              "<div class='loc-popup'>"
                + (location.imageName ? "<img class='loc-img-blur' src='" + apiUrl + '/locations/image/' + location.imageName + "' />" : '')
                + (location.imageName ? "<img class='loc-img' src='" + apiUrl + '/locations/image/' + location.imageName + "' />" : '')
                  + "<div class='footer'>"
                    +"<h4>" + location.title + "</h4>"
                    +"<p>" + (location.description || '') + "</p>"
                    +"<div class='socket'>"
                      +"<small>" + this.$t('main.pointAdded') + ": " + (location.userFirstName || '') +" | " + this.$t('main.pointDate') + ": " + (dateCreated || '') + "</small>"
                      +"<button class='report' onclick='handleReport("+location.id+")'>" + this.$t('main.pointReport') + "</button>"
                    +"</div>"
                  +"</div>"
                +"</div>"
            }
            const marker = L.marker([location.lat, location.lng], markerOptions);
            this.markersAll.push(marker);
          }
        })
        .catch((error) => {
          console.error('[map] failed to load locations', error);
        });
    },
    createTileLayer (url, options = {}) {
      const layer = L.tileLayer(url, Object.assign({
        // keep more tiles around the viewport, so panning does not show empty
        // squares while the new tiles are still loading
        keepBuffer: 4
      }, options));

      // Leaflet never retries a failed tile, so it stays blank until the map is
      // moved again. Re-request it a few times with an increasing delay.
      layer.on('tileerror', (e) => {
        const tile = e.tile;
        const key = e.coords.z + '/' + e.coords.x + '/' + e.coords.y;

        // tile elements are reused for other coordinates, reset counters then
        if (tile.dataset.retryKey !== key) {
          tile.dataset.retryKey = key;
          tile.dataset.retryCount = '0';
          tile.dataset.retryUrl = tile.src;
        }

        const attempt = Number(tile.dataset.retryCount || 0);
        if (attempt >= TILE_RETRIES) return;

        tile.dataset.retryCount = String(attempt + 1);
        const retryUrl = tile.dataset.retryUrl;

        setTimeout(() => {
          // the tile could have been reused for another position in the meantime
          if (tile.dataset.retryKey !== key) return;
          tile.src = retryUrl + (retryUrl.indexOf('?') === -1 ? '?' : '&') + 'retry=' + (attempt + 1);
        }, TILE_RETRY_DELAY * Math.pow(2, attempt));
      });

      layer.on('tileload', (e) => {
        delete e.tile.dataset.retryKey;
        delete e.tile.dataset.retryCount;
      });

      return layer;
    },
    handleResize () {
      // Leaflet does not reload tiles when only the viewport size changes
      // (mobile address bar, window resize)
      if (this.resizeTimer) clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.map) this.map.invalidateSize();
      }, 250);
    },
    getUserPos () {
      if (!this.map) return;
      const map = this.map
      map.locate({
        setView: true,
        enableHighAccuracy: true
      }).on('locationfound', function(e) {
        var marker = new L.marker(e.latlng);
        marker.addTo(map);
      });
    }
  }
}
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
  #map, section {height: 100%; width: 100%;}
  #cur-position {position: fixed; bottom: 374px; right: 10px; padding: 6px; width: 40px; z-index: 500; cursor: pointer;}
</style>
<style>
#map-filter {
  position: fixed;
  bottom: 112px;
  right: 10px;
  z-index: 500;
}
#map-filter label.btn {
  width: 40px;
  padding: 6px;
}
.leaflet-popup-content {
  width: 480px!important;
  height: 480px;
  margin: 14px 18px;
}
.leaflet-control-layers label {
  margin: 0.1rem 0;
}
.loc-popup {
  display: flex;
  justify-content: center;
  align-content: center;
  position: relative;
  overflow: hidden;
  max-width: 480px;
  max-height: 480px;
  width:80vw;
  height:100%;
  border-radius: 8px;
}
@media (max-width: 768px) {
  .leaflet-popup-content {
    max-width: 80vw!important;
    max-height: 380px;
    overflow: hidden;
    border-radius: 8px;
  }
  .loc-popup {
    text-align: center;
    position: relative;
    overflow: hidden;
    border-radius: 8px;
  }
}
.loc-popup .loc-img {
  position: absolute;
  top:0; left:0;
  width:100%;
  height:100%;
  object-fit: contain;
}
.loc-popup .loc-img-blur {
  position: absolute;
  top:0; left:0;
  width:100%;
  height:100%;
  object-fit: cover;
  filter: blur(8px);
  -webkit-filter: blur(8px);
  z-index:0!important;
}
.loc-popup .footer {
  position: absolute;
  width:100%;
  bottom:0;
  background-color: rgba(255,255,255,0.7);
  padding:0.3rem 0.5rem;
  z-index:100!important;
}
.loc-popup .socket {
  overflow: hidden;
  margin: 0 auto;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.loc-popup p {
  font-size: 14px;
  margin: 0;
  padding-bottom:0;
}
.loc-popup h4 {
  font-size:16px;
  font-weight: bold;
  margin: 0;
  padding-top:0;
}
.loc-popup small {
  font-size: 10px;
  float: left;
}
.loc-popup .report {
  border:1px solid #1a2740;
  background: white;
  border-radius: 4px;
}
.loc-popup p {
    margin:0;
}
.locations div[role=dialog] {
  max-width: 90vw!important;
}
</style>
