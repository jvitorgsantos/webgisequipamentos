/**
 * Logica Principal do WebGIS CDHU - Equipamentos Publicos
 * Suporte a filtragem multidimensional, localizacao e filtragem de empreendimentos CDHU,
 * visualizacao cartografica de equipamentos sem agrupamento na exportacao,
 * indicadores estatisticos (Chart.js) e exportacao em altissima resolucao (PDF A4 / PNG a 600 DPI)
 * com proporcao 1:1 e isolamento do buffer do empreendimento selecionado.
 */

document.addEventListener('DOMContentLoaded', () => {
    // ==========================================================================
    // ESTADO GLOBAL DA APLICACAO
    // ==========================================================================
    const state = {
        map: null,
        activeBaseMapLayer: null,
        baseMapLayers: {},
        
        // Dados Cartograficos
        rawEquipamentos: null,
        rawEmpreendimentos: null,
        rawLimites: null,
        rawMunicipios: null,
        rawRegionais: null,
        
        // Camadas no Mapa
        markersClusterGroup: null,
        markersSimpleGroup: null,
        empreendimentosLayer: null,
        limitesLayer: null,
        limiteHighlightLayer: null,
        municipiosLayer: null,
        regionaisLayer: null,
        userLayers: [],
        
        // Filtros Ativos
        activeFilters: {
            regional: 'ALL',
            municipio: 'ALL',
            empreendimento: 'ALL',
            categories: new Set(Object.keys(CONFIG.categories)),
            search: '',
            clustering: true
        },
        
        filteredFeatures: [],
        
        // Graficos Chart.js
        charts: {
            donut: null,
            barCategory: null
        },
        
        // Mapeamentos Rapidos
        limiteGeomMap: new Map(),        // Nome do Empreendimento => MultiLineString/Polygon Feature
        empreendimentoGeomMap: new Map() // Nome do Empreendimento => Point Feature
    };

    // ==========================================================================
    // INICIALIZACAO
    // ==========================================================================
    initMap();
    setupEventListeners();
    loadData();

    // ==========================================================================
    // 1. INICIALIZACAO DO MAPA E BASEMAPS
    // ==========================================================================
    function initMap() {
        state.map = L.map('map', {
            center: [-23.5505, -46.6333],
            zoom: 10,
            zoomControl: false,
            preferCanvas: true // Renderiza vetores em Canvas HTML5 para maxima fidelidade
        });

        L.control.zoom({ position: 'topright' }).addTo(state.map);

        // Inicializa os grupos de camadas de marcadores
        state.markersClusterGroup = L.markerClusterGroup({
            chunkedLoading: true,
            maxClusterRadius: 45,
            spiderfyOnMaxZoom: true,
            showCoverageOnHover: false,
            iconCreateFunction: function(cluster) {
                const count = cluster.getChildCount();
                let sizeClass = 'marker-cluster-small';
                let sizePx = 36;
                
                if (count > 50) {
                    sizeClass = 'marker-cluster-medium';
                    sizePx = 42;
                }
                if (count > 200) {
                    sizeClass = 'marker-cluster-large';
                    sizePx = 48;
                }
                
                return L.divIcon({
                    html: `<div><span>${count}</span></div>`,
                    className: `marker-cluster-custom ${sizeClass}`,
                    iconSize: L.point(sizePx, sizePx)
                });
            }
        });

        state.markersSimpleGroup = L.layerGroup();
        state.empreendimentosLayer = L.layerGroup().addTo(state.map);
        state.limitesLayer = L.layerGroup().addTo(state.map);
        state.limiteHighlightLayer = L.layerGroup().addTo(state.map);

        // Constroi o seletor de Basemaps
        const container = document.getElementById('basemapContainer');
        if (container) {
            container.innerHTML = '';
            CONFIG.baseMaps.forEach((bm, idx) => {
                const tileLayer = L.tileLayer(bm.url, {
                    attribution: bm.attribution,
                    maxZoom: bm.maxZoom,
                    crossOrigin: true
                });
                state.baseMapLayers[bm.id] = tileLayer;

                if (idx === 0) {
                    tileLayer.addTo(state.map);
                    state.activeBaseMapLayer = tileLayer;
                }

                const card = document.createElement('div');
                card.className = `basemap-card ${idx === 0 ? 'active' : ''}`;
                card.dataset.id = bm.id;
                
                let iconClass = 'fa-earth-americas';
                if (bm.id === 'light') iconClass = 'fa-map';
                if (bm.id === 'dark') iconClass = 'fa-moon';
                if (bm.id === 'osm') iconClass = 'fa-road';

                card.innerHTML = `
                    <i class="fa-solid ${iconClass}"></i>
                    <span>${bm.name}</span>
                `;

                card.addEventListener('click', () => switchBaseMap(bm.id));
                container.appendChild(card);
            });
        }
    }

    function switchBaseMap(id) {
        if (state.activeBaseMapLayer) {
            state.map.removeLayer(state.activeBaseMapLayer);
        }
        state.activeBaseMapLayer = state.baseMapLayers[id];
        state.activeBaseMapLayer.addTo(state.map);

        document.querySelectorAll('.basemap-card').forEach(card => {
            card.classList.toggle('active', card.dataset.id === id);
        });
    }

    // ==========================================================================
    // 2. CARREGAMENTO DOS DADOS (GEOJSON)
    // ==========================================================================
    async function loadData() {
        showToast('Carregando dados cartograficos...', 'info');

        try {
            // 1. Carrega Limites de Entorno dos Empreendimentos (Poligonos)
            try {
                const resLimites = await fetch(CONFIG.dataPath.limitesAreas + '?t=' + Date.now());
                if (resLimites.ok) {
                    state.rawLimites = await resLimites.json();
                    if (state.rawLimites && state.rawLimites.features) {
                        state.rawLimites.features.forEach(f => {
                            const name = f.properties && (f.properties.Name || f.properties.name || f.properties.NOME);
                            if (name) {
                                state.limiteGeomMap.set(String(name).trim(), f);
                            }
                        });
                        renderLimitesLayer();
                    }
                }
            } catch (errLim) {
                console.warn('Aviso ao carregar limites_areas.geojson:', errLim);
            }

            // 2. Carrega Empreendimentos CDHU (Pontos de Localizacao)
            try {
                const resEmp = await fetch(CONFIG.dataPath.empreendimentos + '?t=' + Date.now());
                if (resEmp.ok) {
                    state.rawEmpreendimentos = await resEmp.json();
                    if (state.rawEmpreendimentos && state.rawEmpreendimentos.features) {
                        state.rawEmpreendimentos.features.forEach(f => {
                            const name = f.properties && (f.properties.Name || f.properties.name || f.properties.NOME);
                            if (name) {
                                state.empreendimentoGeomMap.set(String(name).trim(), f);
                            }
                        });
                    }
                }
            } catch (errEmp) {
                console.warn('Aviso ao carregar empreendimentos_cdhu.geojson:', errEmp);
            }

            // 3. Carrega Camadas de Contexto (Opcionais)
            loadReferenceLayers();

            // 4. Carrega Camada Principal de Equipamentos Publicos
            const response = await fetch(CONFIG.dataPath.equipamentos + '?t=' + Date.now());
            if (!response.ok) throw new Error('Nao foi possivel ler o arquivo equipamentos_areas.geojson');
            
            state.rawEquipamentos = await response.json();
            
            // Popula os seletores de filtros
            populateDropdowns();
            renderCategoryFilterCheckboxes();
            renderMapLegend();
            
            // Aplica filtros e renderiza
            applyFilters();
            
            showToast(`Carregados ${state.rawEquipamentos.features.length} equipamentos publicos em 28 empreendimentos CDHU!`, 'success');

        } catch (err) {
            console.error('[WebGIS] Erro critico ao carregar dados:', err);
            showToast('Erro ao carregar dados do GeoJSON. Verifique a pasta local.', 'error');
        }
    }

    async function loadReferenceLayers() {
        // Municipios
        try {
            const resMun = await fetch(CONFIG.dataPath.municipios + '?t=' + Date.now());
            if (resMun.ok) {
                state.rawMunicipios = await resMun.json();
                state.municipiosLayer = L.geoJSON(state.rawMunicipios, {
                    style: CONFIG.layerStyles.municipios,
                    onEachFeature: (feature, layer) => {
                        const munName = feature.properties ? (feature.properties.NM_MUN || feature.properties.name || '') : '';
                        if (munName) layer.bindTooltip(munName, { sticky: true, className: 'ref-tooltip' });
                    }
                });
            }
        } catch (e) { console.warn('Camada municipios nao carregada:', e); }

        // Regionais
        try {
            const resReg = await fetch(CONFIG.dataPath.regionais + '?t=' + Date.now());
            if (resReg.ok) {
                state.rawRegionais = await resReg.json();
                state.regionaisLayer = L.geoJSON(state.rawRegionais, {
                    style: CONFIG.layerStyles.regionais,
                    onEachFeature: (feature, layer) => {
                        const regName = feature.properties ? (feature.properties.Regional_CDHU || feature.properties.name || '') : '';
                        if (regName) layer.bindTooltip(`Regional ${regName}`, { sticky: true, className: 'ref-tooltip' });
                    }
                });
            }
        } catch (e) { console.warn('Camada regionais nao carregada:', e); }
    }

    // ==========================================================================
    // 3. POVOAMENTO DOS DROPDOWNS E FILTROS DINAMICOS
    // ==========================================================================
    function populateDropdowns() {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;

        const selRegional = document.getElementById('selectRegional');
        const selMunicipio = document.getElementById('selectMunicipio');
        const selEmpreendimento = document.getElementById('selectEmpreendimento');

        const currentRegional = selRegional ? selRegional.value : 'ALL';
        const currentMun = selMunicipio ? selMunicipio.value : 'ALL';
        const currentEmp = selEmpreendimento ? selEmpreendimento.value : 'ALL';

        // 1. Lista de Regionais unicas
        const regionais = new Set();
        state.rawEquipamentos.features.forEach(f => {
            const r = f.properties && f.properties.reg_cdhu;
            if (r) regionais.add(String(r).trim());
        });

        if (selRegional && selRegional.options.length <= 1) {
            selRegional.innerHTML = '<option value="ALL">Todas as Regionais (Consolidado)</option>';
            [...regionais].sort().forEach(r => {
                const opt = document.createElement('option');
                opt.value = r;
                opt.textContent = r;
                selRegional.appendChild(opt);
            });
        }

        // 2. Lista de Municipios (filtrada pela Regional selecionada)
        const municipios = new Set();
        state.rawEquipamentos.features.forEach(f => {
            const props = f.properties || {};
            const regMatch = currentRegional === 'ALL' || String(props.reg_cdhu).trim() === currentRegional;
            if (regMatch && props.nm_mun) {
                municipios.add(String(props.nm_mun).trim());
            }
        });

        if (selMunicipio) {
            selMunicipio.innerHTML = '<option value="ALL">Todos os Municipios</option>';
            [...municipios].sort().forEach(m => {
                const opt = document.createElement('option');
                opt.value = m;
                opt.textContent = m;
                if (m === currentMun) opt.selected = true;
                selMunicipio.appendChild(opt);
            });
        }

        // 3. Lista de Empreendimentos (filtrada por Regional e Municipio)
        const empreendimentos = new Set();
        state.rawEquipamentos.features.forEach(f => {
            const props = f.properties || {};
            const regMatch = currentRegional === 'ALL' || String(props.reg_cdhu).trim() === currentRegional;
            const munMatch = currentMun === 'ALL' || String(props.nm_mun).trim() === currentMun;
            if (regMatch && munMatch && props.nome_emp) {
                empreendimentos.add(String(props.nome_emp).trim());
            }
        });

        if (selEmpreendimento) {
            selEmpreendimento.innerHTML = '<option value="ALL">Todos os Empreendimentos</option>';
            [...empreendimentos].sort().forEach(e => {
                const opt = document.createElement('option');
                opt.value = e;
                opt.textContent = e;
                if (e === currentEmp) opt.selected = true;
                selEmpreendimento.appendChild(opt);
            });
        }
    }

    function renderCategoryFilterCheckboxes() {
        const container = document.getElementById('categoryFilterContainer');
        if (!container) return;
        container.innerHTML = '';

        Object.keys(CONFIG.categories).forEach(catKey => {
            const catCfg = CONFIG.categories[catKey];
            const isChecked = state.activeFilters.categories.has(catKey);

            const item = document.createElement('div');
            item.className = `category-item ${isChecked ? '' : 'disabled'}`;
            item.dataset.category = catKey;

            item.innerHTML = `
                <div class="category-label">
                    <input type="checkbox" id="chk_cat_${catKey.replace(/\s+/g, '_')}" ${isChecked ? 'checked' : ''} style="cursor:pointer;">
                    <span class="category-icon-badge" style="background: ${catCfg.color}; border: 1px solid ${catCfg.border};">
                        <i class="fa-solid ${catCfg.icon}"></i>
                    </span>
                    <span>${catCfg.label}</span>
                </div>
                <span class="category-count" id="count_cat_${catKey.replace(/\s+/g, '_')}">0</span>
            `;

            const checkbox = item.querySelector('input[type="checkbox"]');
            checkbox.addEventListener('change', (e) => {
                e.stopPropagation();
                if (e.target.checked) {
                    state.activeFilters.categories.add(catKey);
                    item.classList.remove('disabled');
                } else {
                    state.activeFilters.categories.delete(catKey);
                    item.classList.add('disabled');
                }
                applyFilters();
            });

            item.addEventListener('click', (e) => {
                if (e.target.tagName !== 'INPUT') {
                    checkbox.checked = !checkbox.checked;
                    checkbox.dispatchEvent(new Event('change'));
                }
            });

            container.appendChild(item);
        });
    }

    function renderMapLegend() {
        const container = document.getElementById('legendContainer');
        if (!container) return;
        container.innerHTML = '';

        Object.keys(CONFIG.categories).forEach(catKey => {
            const catCfg = CONFIG.categories[catKey];
            const row = document.createElement('div');
            row.className = 'legend-row';
            row.id = `legend_row_${catKey.replace(/\s+/g, '_')}`;

            row.innerHTML = `
                <div class="legend-row-left">
                    <span class="legend-icon-badge" style="background: ${catCfg.color};">
                        <i class="fa-solid ${catCfg.icon}"></i>
                    </span>
                    <span>${catCfg.label}</span>
                </div>
                <span class="legend-count-pill" id="legend_count_${catKey.replace(/\s+/g, '_')}">0</span>
            `;
            container.appendChild(row);
        });
    }

    // ==========================================================================
    // 4. APLICACAO DOS FILTROS E RENDERIZACAO DOS MARCADORES
    // ==========================================================================
    function applyFilters() {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;

        const { regional, municipio, empreendimento, categories, search } = state.activeFilters;
        const searchTerms = search ? search.toLowerCase().trim() : '';

        // Contadores por categoria
        const categoryCounts = {};
        Object.keys(CONFIG.categories).forEach(k => { categoryCounts[k] = 0; });

        // Filtra as feicoes de equipamentos
        state.filteredFeatures = state.rawEquipamentos.features.filter(f => {
            const props = f.properties || {};
            const cat = props.categoria || 'Nao Categorizado';
            const reg = props.reg_cdhu || '';
            const mun = props.nm_mun || '';
            const emp = props.nome_emp || '';
            const nomeEqp = props.nome_eqp || '';

            // Filtro Regional
            if (regional !== 'ALL' && reg !== regional) return false;

            // Filtro Municipio
            if (municipio !== 'ALL' && mun !== municipio) return false;

            // Filtro Empreendimento
            if (empreendimento !== 'ALL' && emp !== empreendimento) return false;

            // Filtro Busca por Texto
            if (searchTerms) {
                const combined = `${nomeEqp} ${cat} ${emp} ${mun} ${reg}`.toLowerCase();
                if (!combined.includes(searchTerms)) return false;
            }

            // Incrementa contagem global para os filtros geograficos ativos
            if (categoryCounts[cat] !== undefined) {
                categoryCounts[cat]++;
            }

            // Filtro de Categorias Ativas
            if (!categories.has(cat)) return false;

            return true;
        });

        // Atualiza os contadores na barra lateral e na legenda
        Object.keys(CONFIG.categories).forEach(k => {
            const count = categoryCounts[k] || 0;
            const safeId = k.replace(/\s+/g, '_');
            
            const badgeCount = document.getElementById(`count_cat_${safeId}`);
            if (badgeCount) badgeCount.textContent = count.toLocaleString('pt-BR');
            
            const legendCount = document.getElementById(`legend_count_${safeId}`);
            if (legendCount) legendCount.textContent = count.toLocaleString('pt-BR');

            const legendRow = document.getElementById(`legend_row_${safeId}`);
            if (legendRow) {
                legendRow.style.opacity = state.activeFilters.categories.has(k) ? '1' : '0.35';
            }
        });

        // Renderiza os marcadores de equipamentos no mapa
        renderMarkers();

        // Renderiza os pontos de localizacao dos empreendimentos CDHU
        renderEmpreendimentosMarkers();

        // Renderiza o destaque do poligono de entorno do empreendimento
        renderEmpreendimentoHighlight();

        // Atualiza o painel de estatisticas / graficos
        updateStatistics();
    }

    function renderMarkers() {
        // Limpa camadas anteriores
        state.markersClusterGroup.clearLayers();
        state.markersSimpleGroup.clearLayers();
        if (state.map.hasLayer(state.markersClusterGroup)) state.map.removeLayer(state.markersClusterGroup);
        if (state.map.hasLayer(state.markersSimpleGroup)) state.map.removeLayer(state.markersSimpleGroup);

        const markers = [];

        state.filteredFeatures.forEach(f => {
            if (!f.geometry || !f.geometry.coordinates) return;
            const coords = f.geometry.coordinates; // [lng, lat]
            const lat = coords[1];
            const lng = coords[0];

            if (isNaN(lat) || isNaN(lng)) return;

            const props = f.properties || {};
            const cat = props.categoria || 'Nao Categorizado';
            const catCfg = CONFIG.categories[cat] || {
                color: '#38bdf8',
                border: '#0284c7',
                icon: 'fa-location-dot',
                label: cat
            };

            // Custom DivIcon com borda branca e sombra destacada
            const customIcon = L.divIcon({
                className: 'custom-eqp-pin-wrapper',
                html: `
                    <div class="custom-eqp-pin" style="background: ${catCfg.color}; border: 2px solid #ffffff; width: 28px; height: 28px;">
                        <i class="fa-solid ${catCfg.icon}"></i>
                    </div>
                `,
                iconSize: [28, 28],
                iconAnchor: [14, 14],
                popupAnchor: [0, -15]
            });

            const marker = L.marker([lat, lng], { icon: customIcon });

            // Popup Rico
            const popupHtml = `
                <div class="popup-container">
                    <span class="popup-category-badge" style="background: ${catCfg.color};">
                        <i class="fa-solid ${catCfg.icon}"></i> ${catCfg.label}
                    </span>
                    <div class="popup-title">${props.nome_eqp || 'Equipamento Sem Nome'}</div>
                    <div class="popup-details">
                        <div class="popup-row">
                            <i class="fa-solid fa-hotel"></i>
                            <span>Empreendimento: <strong>${props.nome_emp || 'N/D'}</strong></span>
                        </div>
                        <div class="popup-row">
                            <i class="fa-solid fa-city"></i>
                            <span>Municipio: <strong>${props.nm_mun || 'N/D'}</strong></span>
                        </div>
                        <div class="popup-row">
                            <i class="fa-solid fa-map-location-dot"></i>
                            <span>Regional CDHU: <strong>${props.reg_cdhu || 'N/D'}</strong></span>
                        </div>
                        <div class="popup-row" style="font-size: 0.74rem; color: #8da6a8; margin-top: 4px;">
                            <i class="fa-solid fa-crosshairs"></i>
                            <span>Coord: ${lat.toFixed(5)}, ${lng.toFixed(5)}</span>
                        </div>
                    </div>
                </div>
            `;

            marker.bindPopup(popupHtml, { maxWidth: 320 });
            marker.bindTooltip(props.nome_eqp || catCfg.label, {
                direction: 'top',
                offset: [0, -15],
                className: 'eqp-tooltip'
            });

            markers.push(marker);
        });

        // Adiciona ao mapa com ou sem cluster conforme o estado atual
        if (state.activeFilters.clustering) {
            state.markersClusterGroup.addLayers(markers);
            state.map.addLayer(state.markersClusterGroup);
        } else {
            markers.forEach(m => state.markersSimpleGroup.addLayer(m));
            state.map.addLayer(state.markersSimpleGroup);
        }
    }

    function renderEmpreendimentosMarkers() {
        if (!state.empreendimentosLayer) return;
        state.empreendimentosLayer.clearLayers();

        if (!state.rawEmpreendimentos || !state.rawEmpreendimentos.features) return;

        const { regional, municipio, empreendimento } = state.activeFilters;

        state.rawEmpreendimentos.features.forEach(f => {
            if (!f.geometry || !f.geometry.coordinates) return;
            const coords = f.geometry.coordinates;
            const lng = coords[0];
            const lat = coords[1];
            if (isNaN(lat) || isNaN(lng)) return;

            const name = f.properties && (f.properties.Name || f.properties.name || f.properties.NOME);
            const cleanName = name ? String(name).trim() : 'Empreendimento CDHU';

            // Verifica se o empreendimento esta de acordo com o filtro ativo
            if (empreendimento !== 'ALL' && cleanName !== empreendimento) {
                return; // Oculta os outros se um estiver selecionado
            }

            // Custom CDHU Housing Marker
            const isSelected = cleanName === empreendimento;
            const pinSize = isSelected ? 42 : 34;
            const iconSize = isSelected ? 18 : 14;

            const empIcon = L.divIcon({
                className: 'custom-emp-pin-wrapper',
                html: `
                    <div class="custom-emp-pin" style="width: ${pinSize}px; height: ${pinSize}px; ${isSelected ? 'background: linear-gradient(135deg, #f97316, #ea580c); box-shadow: 0 0 24px rgba(249, 115, 22, 1), 0 0 0 4px #ffffff;' : ''}">
                        <i class="fa-solid fa-hotel" style="font-size: ${iconSize}px;"></i>
                    </div>
                `,
                iconSize: [pinSize, pinSize],
                iconAnchor: [pinSize / 2, pinSize / 2],
                popupAnchor: [0, -pinSize / 2]
            });

            const marker = L.marker([lat, lng], { icon: empIcon, zIndexOffset: 2000 });

            // Popup para Empreendimento CDHU com acao de filtro direto
            const popupContent = document.createElement('div');
            popupContent.className = 'popup-container';
            popupContent.innerHTML = `
                <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
                    <span style="background: #ef4444; color: #fff; font-size: 0.7rem; font-weight: 700; padding: 2px 8px; border-radius: 12px; text-transform: uppercase;">
                        <i class="fa-solid fa-hotel"></i> Empreendimento CDHU
                    </span>
                </div>
                <div class="popup-title">${cleanName}</div>
                <div class="popup-details">
                    <div class="popup-row">
                        <i class="fa-solid fa-crosshairs"></i>
                        <span>Coordenadas: <strong>${lat.toFixed(5)}, ${lng.toFixed(5)}</strong></span>
                    </div>
                </div>
                <button class="btn-filter-emp-action" style="margin-top: 10px; width: 100%; padding: 7px 12px; background: #008f97; color: #ffffff; border: none; border-radius: 6px; font-weight: 700; font-size: 0.8rem; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;">
                    <i class="fa-solid fa-filter"></i> Filtrar Equipamentos deste Entorno
                </button>
            `;

            popupContent.querySelector('.btn-filter-emp-action').addEventListener('click', () => {
                const selEmp = document.getElementById('selectEmpreendimento');
                if (selEmp) {
                    selEmp.value = cleanName;
                    selEmp.dispatchEvent(new Event('change'));
                }
                marker.closePopup();
            });

            marker.bindPopup(popupContent, { maxWidth: 300 });
            marker.bindTooltip(`Empreendimento: ${cleanName}`, { direction: 'top', offset: [0, -pinSize / 2], className: 'emp-tooltip' });

            state.empreendimentosLayer.addLayer(marker);
        });
    }

    function renderLimitesLayer() {
        if (!state.rawLimites || !state.rawLimites.features) return;
        state.limitesLayer.clearLayers();

        const geoLayer = L.geoJSON(state.rawLimites, {
            style: CONFIG.layerStyles.limitesAreas,
            onEachFeature: (f, layer) => {
                const name = f.properties && (f.properties.Name || f.properties.name);
                if (name) {
                    layer.bindTooltip(`Area de Entorno: ${name}`, { sticky: true, className: 'limite-tooltip' });
                    layer.on('click', () => {
                        const selEmp = document.getElementById('selectEmpreendimento');
                        if (selEmp) {
                            selEmp.value = name;
                            selEmp.dispatchEvent(new Event('change'));
                        }
                    });
                }
            }
        });

        state.limitesLayer.addLayer(geoLayer);
    }

    function renderEmpreendimentoHighlight() {
        state.limiteHighlightLayer.clearLayers();
        const { empreendimento } = state.activeFilters;
        const btnZoom = document.getElementById('btnZoomEmp');

        if (empreendimento && empreendimento !== 'ALL') {
            if (btnZoom) btnZoom.style.display = 'inline-flex';
            
            const feature = state.limiteGeomMap.get(empreendimento);
            if (feature) {
                const highlightGeo = L.geoJSON(feature, {
                    style: CONFIG.layerStyles.limiteAreaHighlight
                });
                state.limiteHighlightLayer.addLayer(highlightGeo);
            }
        } else {
            if (btnZoom) btnZoom.style.display = 'none';
        }
    }

    function zoomToActiveEmpreendimento(customPadding = [25, 25]) {
        const { empreendimento } = state.activeFilters;
        if (empreendimento && empreendimento !== 'ALL') {
            const feature = state.limiteGeomMap.get(empreendimento);
            if (feature) {
                const tempLayer = L.geoJSON(feature);
                state.map.fitBounds(tempLayer.getBounds(), { padding: customPadding, maxZoom: 18, animate: false });
                return;
            }
        }
        
        // Se houver feicoes filtradas, enquadra nelas
        if (state.filteredFeatures.length > 0) {
            const group = state.activeFilters.clustering ? state.markersClusterGroup : state.markersSimpleGroup;
            const bounds = group.getBounds();
            if (bounds.isValid()) {
                state.map.fitBounds(bounds, { padding: customPadding, maxZoom: 18, animate: false });
            }
        }
    }

    // ==========================================================================
    // 5. PAINEL DE ESTATISTICAS E GRAFICOS (CHART.JS)
    // ==========================================================================
    function updateStatistics() {
        const total = state.filteredFeatures.length;
        
        // Contagem por Categoria
        const counts = {};
        Object.keys(CONFIG.categories).forEach(k => { counts[k] = 0; });
        
        const emps = new Set();
        const muns = new Set();

        state.filteredFeatures.forEach(f => {
            const p = f.properties || {};
            const cat = p.categoria;
            if (counts[cat] !== undefined) counts[cat]++;
            if (p.nome_emp) emps.add(p.nome_emp);
            if (p.nm_mun) muns.add(p.nm_mun);
        });

        // Atualiza KPIs
        setKpi('kpiTotal', total.toLocaleString('pt-BR'));
        setKpi('kpiSubContext', `${emps.size} emp. / ${muns.size} mun.`);

        const catMap = {
            'SaÃºde': { id: 'kpiSaude', pctId: 'kpiSaudePct' },
            'Escolas e Creches': { id: 'kpiEducacao', pctId: 'kpiEducacaoPct' },
            'AssistÃªncia Social': { id: 'kpiSocial', pctId: 'kpiSocialPct' },
            'ServiÃ§os PÃºblicos': { id: 'kpiServicos', pctId: 'kpiServicosPct' },
            'Cultura, Esporte e Lazer': { id: 'kpiLazer', pctId: 'kpiLazerPct' },
            'Transporte FerroviÃ¡rio': { id: 'kpiFerrovia', pctId: 'kpiFerroviaPct' },
            'Transporte RodoviÃ¡rio': { id: 'kpiRodoviario', pctId: 'kpiRodoviarioPct' }
        };

        Object.keys(catMap).forEach(k => {
            const count = counts[k] || 0;
            const pct = total > 0 ? ((count / total) * 100).toFixed(1) + '%' : '0%';
            setKpi(catMap[k].id, count.toLocaleString('pt-BR'));
            setKpi(catMap[k].pctId, pct);
        });

        // Contexto no Modal
        const ctxEl = document.getElementById('statsModalContext');
        if (ctxEl) {
            const { regional, municipio, empreendimento } = state.activeFilters;
            if (empreendimento !== 'ALL') ctxEl.textContent = `Empreendimento: ${empreendimento}`;
            else if (municipio !== 'ALL') ctxEl.textContent = `Municipio: ${municipio}`;
            else if (regional !== 'ALL') ctxEl.textContent = `Regional: ${regional}`;
            else ctxEl.textContent = 'Consolidado Geral (SP)';
        }

        const bannerText = document.getElementById('statsFilterBannerText');
        if (bannerText) {
            const { regional, municipio, empreendimento } = state.activeFilters;
            bannerText.textContent = `Filtros Ativos: Regional [${regional}], Municipio [${municipio}], Empreendimento [${empreendimento}] - Total: ${total} equipamentos`;
        }

        // Atualiza Graficos
        updateCharts(counts);
    }

    function setKpi(id, text) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    function updateCharts(categoryCounts) {
        const labels = Object.keys(CONFIG.categories);
        const dataValues = labels.map(k => categoryCounts[k] || 0);
        const bgColors = labels.map(k => CONFIG.categories[k].color);

        // 1. Donut Chart
        const donutCtx = document.getElementById('donutChart');
        if (donutCtx) {
            if (state.charts.donut) state.charts.donut.destroy();
            state.charts.donut = new Chart(donutCtx, {
                type: 'doughnut',
                data: {
                    labels: labels,
                    datasets: [{
                        data: dataValues,
                        backgroundColor: bgColors,
                        borderWidth: 2,
                        borderColor: '#092022'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: {
                            position: 'right',
                            labels: {
                                color: '#f8fafc',
                                font: { size: 11, family: 'Inter' },
                                boxWidth: 12,
                                padding: 10
                            }
                        },
                        tooltip: {
                            callbacks: {
                                label: function(ctx) {
                                    const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                                    const val = ctx.raw || 0;
                                    const pct = total > 0 ? ((val / total) * 100).toFixed(1) : 0;
                                    return ` ${ctx.label}: ${val} (${pct}%)`;
                                }
                            }
                        }
                    },
                    cutout: '62%'
                }
            });
        }

        // 2. Bar Chart
        const barCtx = document.getElementById('barChartCategory');
        if (barCtx) {
            if (state.charts.barCategory) state.charts.barCategory.destroy();
            state.charts.barCategory = new Chart(barCtx, {
                type: 'bar',
                data: {
                    labels: labels,
                    datasets: [{
                        label: 'Total de Equipamentos',
                        data: dataValues,
                        backgroundColor: bgColors,
                        borderRadius: 6
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                label: (c) => ` ${c.raw} equipamentos`
                            }
                        }
                    },
                    scales: {
                        x: {
                            ticks: {
                                color: '#D6E3E6',
                                font: { size: 10 },
                                maxRotation: 35,
                                minRotation: 20
                            },
                            grid: { display: false }
                        },
                        y: {
                            ticks: { color: '#8da6a8', font: { size: 10 } },
                            grid: { color: 'rgba(255, 255, 255, 0.08)' }
                        }
                    }
                }
            });
        }
    }

    // ==========================================================================
    // 6. EXPORTACAO DE MAPA EM ALTA RESOLUCAO (600 DPI / 1:1 ASPECT RATIO)
    // ==========================================================================
    function setupExportModal() {
        const scopeSelect = document.getElementById('exportScopeSelect');
        const targetGroup = document.getElementById('exportTargetGroup');
        const targetLabel = document.getElementById('exportTargetLabel');
        const targetSelect = document.getElementById('exportTargetSelect');
        const customTitle = document.getElementById('exportCustomTitle');

        if (!scopeSelect) return;

        function updateExportOptions() {
            const scope = scopeSelect.value;
            if (targetGroup) targetGroup.style.display = 'block';
            if (targetSelect) targetSelect.innerHTML = '';

            if (scope === 'SPECIFIC_EMPREENDIMENTO') {
                if (targetLabel) targetLabel.innerHTML = '<i class="fa-solid fa-hotel"></i> Selecionar Empreendimento';
                const emps = new Set();
                if (state.rawEquipamentos) {
                    state.rawEquipamentos.features.forEach(f => {
                        if (f.properties && f.properties.nome_emp) emps.add(f.properties.nome_emp);
                    });
                }
                [...emps].sort().forEach(e => {
                    const opt = document.createElement('option');
                    opt.value = e;
                    opt.textContent = e;
                    if (state.activeFilters.empreendimento === e) opt.selected = true;
                    targetSelect.appendChild(opt);
                });
                if (customTitle && targetSelect.value) {
                    customTitle.value = `Diagnostico de Equipamentos - Empreendimento ${targetSelect.value}`;
                }
            } else if (scope === 'SPECIFIC_MUNICIPIO') {
                if (targetLabel) targetLabel.innerHTML = '<i class="fa-solid fa-city"></i> Selecionar Municipio';
                const muns = new Set();
                if (state.rawEquipamentos) {
                    state.rawEquipamentos.features.forEach(f => {
                        if (f.properties && f.properties.nm_mun) muns.add(f.properties.nm_mun);
                    });
                }
                [...muns].sort().forEach(m => {
                    const opt = document.createElement('option');
                    opt.value = m;
                    opt.textContent = m;
                    if (state.activeFilters.municipio === m) opt.selected = true;
                    targetSelect.appendChild(opt);
                });
                if (customTitle && targetSelect.value) {
                    customTitle.value = `Equipamentos Publicos - Municipio de ${targetSelect.value}`;
                }
            }
        }

        scopeSelect.addEventListener('change', updateExportOptions);
        if (targetSelect) {
            targetSelect.addEventListener('change', () => {
                const scope = scopeSelect.value;
                if (scope === 'SPECIFIC_EMPREENDIMENTO') customTitle.value = `Diagnostico de Equipamentos - Empreendimento ${targetSelect.value}`;
                if (scope === 'SPECIFIC_MUNICIPIO') customTitle.value = `Equipamentos Publicos - Municipio de ${targetSelect.value}`;
            });
        }

        updateExportOptions();
    }

    async function executeMapExport() {
        const scopeSelect = document.getElementById('exportScopeSelect');
        const targetSelect = document.getElementById('exportTargetSelect');
        const customTitleInput = document.getElementById('exportCustomTitle');
        const formatBtn = document.querySelector('.export-format-btn.active');
        
        const scope = scopeSelect ? scopeSelect.value : 'SPECIFIC_EMPREENDIMENTO';
        const target = targetSelect ? targetSelect.value : '';
        const customTitle = customTitleInput ? customTitleInput.value.trim() : '';
        const format = formatBtn ? formatBtn.dataset.format : 'pdf';

        // Fecha modal
        const modal = document.getElementById('exportModal');
        if (modal) modal.classList.remove('active');

        showToast('Renderizando mapa cartografico em alta definicao (600 DPI)...', 'info');

        // Determina os filtros do escopo
        let targetEmp = 'ALL';
        let targetMun = 'ALL';

        if (scope === 'SPECIFIC_EMPREENDIMENTO' && target) {
            targetEmp = target;
            state.activeFilters.empreendimento = target;
            const selEmp = document.getElementById('selectEmpreendimento');
            if (selEmp) selEmp.value = target;
        } else if (scope === 'SPECIFIC_MUNICIPIO' && target) {
            targetMun = target;
            state.activeFilters.municipio = target;
            state.activeFilters.empreendimento = 'ALL';
            const selMun = document.getElementById('selectMunicipio');
            if (selMun) selMun.value = target;
        }

        // Filtra as feicoes que serao exportadas
        const exportFeatures = state.rawEquipamentos.features.filter(f => {
            const p = f.properties || {};
            if (targetMun !== 'ALL' && p.nm_mun !== targetMun) return false;
            if (targetEmp !== 'ALL' && p.nome_emp !== targetEmp) return false;
            if (!state.activeFilters.categories.has(p.categoria)) return false;
            return true;
        });

        // 1. Coleta estatisticas
        const totalEquipamentos = exportFeatures.length;
        const categoryCounts = {};
        Object.keys(CONFIG.categories).forEach(k => { categoryCounts[k] = 0; });
        
        const emps = new Set();
        const muns = new Set();
        const regs = new Set();

        exportFeatures.forEach(f => {
            const p = f.properties || {};
            const cat = p.categoria;
            if (categoryCounts[cat] !== undefined) categoryCounts[cat]++;
            if (p.nome_emp) emps.add(p.nome_emp);
            if (p.nm_mun) muns.add(p.nm_mun);
            if (p.reg_cdhu) regs.add(p.reg_cdhu);
        });

        const titleText = customTitle || (targetEmp !== 'ALL' ? `Diagnostico de Equipamentos - Empreendimento ${targetEmp}` : `Equipamentos Publicos - Municipio de ${targetMun}`);
        const empLabel = emps.size === 1 ? [...emps][0] : `${emps.size} Empreendimento(s)`;
        const munLabel = muns.size === 1 ? [...muns][0] : `${muns.size} Municipio(s)`;
        const regLabel = regs.size === 1 ? [...regs][0] : `${regs.size} Regional(is)`;

        // 2. Preenche a Secao Inferior da Folha A4 com tipografia 600 DPI
        populatePrintBottomSection(totalEquipamentos, categoryCounts, emps, empLabel, munLabel, regLabel);

        // 3. RENDERIZACAO DO MAPA EM CONTAINER OFFSCREEN COM PROPORCAO EXATA 1:1 (2882 x 1510 px)
        // Isso elimina completamente qualquer estiramento/distorcao do circulo!
        const offscreenContainer = document.getElementById('export-map-offscreen');
        if (!offscreenContainer) {
            showToast('Erro interno no container de exportacao.', 'error');
            return;
        }

        offscreenContainer.innerHTML = '';
        offscreenContainer.style.width = '2882px';
        offscreenContainer.style.height = '1510px';

        const offscreenMap = L.map(offscreenContainer, {
            center: [-23.5505, -46.6333],
            zoom: 13,
            zoomControl: false,
            attributionControl: false,
            preferCanvas: true,
            fadeAnimation: false,
            zoomAnimation: false
        });

        // Adiciona o basemap ativo no mapa de exportacao
        let activeBasemapConfig = CONFIG.baseMaps[0];
        const activeCard = document.querySelector('.basemap-card.active');
        if (activeCard && activeCard.dataset.id) {
            const found = CONFIG.baseMaps.find(b => b.id === activeCard.dataset.id);
            if (found) activeBasemapConfig = found;
        }

        L.tileLayer(activeBasemapConfig.url, {
            maxZoom: activeBasemapConfig.maxZoom,
            crossOrigin: true
        }).addTo(offscreenMap);

        // 4. ADICIONA EXCLUSIVAMENTE O BUFFER DO EMPREENDIMENTO SELECIONADO
        // Nenhum outro circulo vizinho sera renderizado!
        let targetBounds = null;
        if (targetEmp !== 'ALL') {
            const bufferFeat = state.limiteGeomMap.get(targetEmp);
            if (bufferFeat) {
                const bufferLayer = L.geoJSON(bufferFeat, {
                    style: {
                        color: '#f97316',        // Laranja vibrante
                        weight: 6,
                        dashArray: '12, 10',
                        fillColor: '#fdba74',
                        fillOpacity: 0.15
                    }
                }).addTo(offscreenMap);
                targetBounds = bufferLayer.getBounds();
            }

            // Adiciona o Ponto de Localizacao do Empreendimento CDHU no centro do buffer
            const empPointFeat = state.empreendimentoGeomMap.get(targetEmp);
            if (empPointFeat && empPointFeat.geometry && empPointFeat.geometry.coordinates) {
                const epCoords = empPointFeat.geometry.coordinates;
                const empMarkerIcon = L.divIcon({
                    className: 'custom-emp-pin-print',
                    html: `
                        <div class="custom-emp-pin" style="width: 48px; height: 48px; background: linear-gradient(135deg, #ef4444, #991b1b); border: 4px solid #ffffff; box-shadow: 0 0 20px rgba(0,0,0,0.8);">
                            <i class="fa-solid fa-hotel" style="font-size: 22px; color: #ffffff;"></i>
                        </div>
                    `,
                    iconSize: [48, 48],
                    iconAnchor: [24, 24]
                });
                L.marker([epCoords[1], epCoords[0]], { icon: empMarkerIcon, zIndexOffset: 3000 }).addTo(offscreenMap);
            }
        } else if (targetMun !== 'ALL') {
            // Se for exportacao por municipio, adiciona os buffers e empreendimentos daquele municipio
            emps.forEach(empName => {
                const bFeat = state.limiteGeomMap.get(empName);
                if (bFeat) {
                    L.geoJSON(bFeat, {
                        style: { color: '#00d2d3', weight: 4, dashArray: '10, 8', fillOpacity: 0.1 }
                    }).addTo(offscreenMap);
                }
                const pFeat = state.empreendimentoGeomMap.get(empName);
                if (pFeat && pFeat.geometry) {
                    const c = pFeat.geometry.coordinates;
                    const mIcon = L.divIcon({
                        html: `<div class="custom-emp-pin" style="width: 42px; height: 42px; border: 3px solid #ffffff;"><i class="fa-solid fa-hotel" style="font-size: 18px; color: #ffffff;"></i></div>`,
                        iconSize: [42, 42],
                        iconAnchor: [21, 21]
                    });
                    L.marker([c[1], c[0]], { icon: mIcon }).addTo(offscreenMap);
                }
            });
        }

        // 5. ADICIONA OS PINS INDIVIDUAIS DE EQUIPAMENTOS (SEM CLUSTER, COM ALTA DEFINICAO)
        const pointsGroup = L.featureGroup();
        exportFeatures.forEach(f => {
            if (!f.geometry || !f.geometry.coordinates) return;
            const coords = f.geometry.coordinates;
            const lat = coords[1];
            const lng = coords[0];
            if (isNaN(lat) || isNaN(lng)) return;

            const p = f.properties || {};
            const cat = p.categoria || 'Nao Categorizado';
            const catCfg = CONFIG.categories[cat] || {
                color: '#38bdf8',
                icon: 'fa-location-dot',
                label: cat
            };

            // Pin ampliado e ultranitido para a prancha 600 DPI
            const customIcon = L.divIcon({
                className: 'custom-eqp-pin-wrapper',
                html: `
                    <div class="custom-eqp-pin" style="background: ${catCfg.color}; border: 3px solid #ffffff; width: 40px; height: 40px; box-shadow: 0 0 14px rgba(0,0,0,0.7);">
                        <i class="fa-solid ${catCfg.icon}" style="font-size: 17px; color: #ffffff;"></i>
                    </div>
                `,
                iconSize: [40, 40],
                iconAnchor: [20, 20]
            });

            const marker = L.marker([lat, lng], { icon: customIcon });
            pointsGroup.addLayer(marker);
        });
        pointsGroup.addTo(offscreenMap);

        // 6. ENQUADRAMENTO PERFEITO NA PROPORCAO DA FOLHA
        if (targetBounds && targetBounds.isValid()) {
            offscreenMap.fitBounds(targetBounds, { padding: [25, 25], maxZoom: 18, animate: false });
        } else if (pointsGroup.getLayers().length > 0) {
            offscreenMap.fitBounds(pointsGroup.getBounds(), { padding: [35, 35], maxZoom: 18, animate: false });
        }

        offscreenMap.invalidateSize(false);

        // Aguarda os tiles de satelite/vetor carregarem com crossOrigin
        await new Promise(r => setTimeout(r, 2600));

        // 7. CAPTURA DO MAPA (Aspect Ratio 100% fiel, ZERO distorcao)
        let mapCanvas;
        try {
            mapCanvas = await html2canvas(offscreenContainer, {
                useCORS: true,
                allowTaint: false,
                scale: 1, // 2882 x 1510 px nativo
                width: 2882,
                height: 1510,
                logging: false
            });
        } catch (err) {
            console.error('[Exportar Mapa Offscreen]', err);
            offscreenMap.remove();
            offscreenContainer.innerHTML = '';
            showToast('Erro ao renderizar imagem do mapa.', 'error');
            return;
        }

        // Libera a memoria do mapa temporario
        offscreenMap.remove();
        offscreenContainer.innerHTML = '';

        // 8. MONTA A PRANCHA A4 (2970 x 2100 px)
        const printLayout = document.getElementById('print-layout');
        const printTitle = document.getElementById('print-title');
        const printDate = document.getElementById('print-date');
        const printMetaFilter = document.getElementById('print-meta-filter');
        const mapContainer = document.getElementById('print-map-container');

        if (printTitle) printTitle.textContent = titleText;
        if (printDate) printDate.textContent = `Atualizado em: ${CONFIG.lastUpdate ? CONFIG.lastUpdate.date : new Date().toLocaleDateString('pt-BR')}`;
        if (printMetaFilter) printMetaFilter.textContent = `${munLabel} - ${empLabel}`;

        mapContainer.innerHTML = '';
        mapCanvas.style.width = '100%';
        mapCanvas.style.height = '100%';
        mapCanvas.style.objectFit = 'contain';
        mapContainer.appendChild(mapCanvas);

        printLayout.style.display = 'flex';

        // 9. EXPORTACAO EM QUALIDADE PROFISSIONAL 600 DPI (html2canvas scale 1.5 a 2.0 = ~4455x3150 px)
        try {
            const finalCanvas = await html2canvas(printLayout, {
                useCORS: true,
                scale: 1.5,
                width: 2970,
                height: 2100,
                logging: false
            });

            printLayout.style.display = 'none';
            mapContainer.innerHTML = ''; // Libera memoria

            const safeFileName = `Mapa_CDHU_Equipamentos_${titleText.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

            if (format === 'png') {
                const link = document.createElement('a');
                link.download = `${safeFileName}.png`;
                link.href = finalCanvas.toDataURL('image/png');
                link.click();
                showToast(`Download de "${safeFileName}.png" (600 DPI) concluido!`, 'success');
            } else if (format === 'pdf') {
                const { jsPDF } = window.jspdf;
                const pdf = new jsPDF({
                    orientation: 'landscape',
                    unit: 'mm',
                    format: 'a4',
                    compress: true
                });
                const pdfW = pdf.internal.pageSize.getWidth();
                const pdfH = pdf.internal.pageSize.getHeight();
                pdf.addImage(finalCanvas.toDataURL('image/jpeg', 0.98), 'JPEG', 0, 0, pdfW, pdfH, undefined, 'FAST');
                pdf.save(`${safeFileName}.pdf`);
                showToast(`Download de "${safeFileName}.pdf" (600 DPI) concluido!`, 'success');
            }

        } catch (err) {
            console.error('[Exportar Final 600DPI]', err);
            printLayout.style.display = 'none';
            mapContainer.innerHTML = '';
            showToast('Erro ao compor o documento de alta resolucao.', 'error');
        }
    }

    function populatePrintBottomSection(totalEquipamentos, categoryCounts, emps, empLabel, munLabel, regLabel) {
        let categoryListHtml = '';
        Object.keys(CONFIG.categories).forEach(catKey => {
            const cfg = CONFIG.categories[catKey];
            const count = categoryCounts[catKey] || 0;
            const pct = totalEquipamentos > 0 ? ((count / totalEquipamentos) * 100).toFixed(1) : '0';

            categoryListHtml += `
                <div class="print-cat-compact-item">
                    <div class="print-cat-compact-header">
                        <div class="print-cat-compact-label">
                            <span class="print-cat-compact-dot" style="background:${cfg.color};"></span>
                            <span>${cfg.label}</span>
                        </div>
                        <div style="font-weight:800; font-size:15px; color:#092022;">${count} <span style="font-weight:600; font-size:13px; color:#567F84;">(${pct}%)</span></div>
                    </div>
                    <div class="print-progress-track">
                        <div class="print-progress-fill" style="width:${pct}%; background:${cfg.color};"></div>
                    </div>
                </div>
            `;
        });

        let legendItemsHtml = '';
        Object.keys(CONFIG.categories).forEach(catKey => {
            const cfg = CONFIG.categories[catKey];
            legendItemsHtml += `
                <div class="print-legend-item-compact">
                    <span class="print-legend-swatch-compact" style="background:${cfg.color};"></span>
                    <span>${cfg.label}</span>
                </div>
            `;
        });
        legendItemsHtml += `
            <div class="print-legend-item-compact">
                <span class="print-legend-swatch-compact" style="border: 2.5px dashed #f97316; background: rgba(253, 186, 116, 0.35);"></span>
                <span>Buffer de Entorno (CDHU)</span>
            </div>
            <div class="print-legend-item-compact">
                <span class="print-legend-swatch-compact" style="background: #ef4444; border: 2px solid #ffffff; border-radius: 50%;"></span>
                <span>Empreendimento CDHU</span>
            </div>
        `;

        const bottomContainer = document.getElementById('print-bottom-container');
        if (bottomContainer) {
            bottomContainer.innerHTML = `
                <!-- COLUNA 1: RESUMO DO ENTORNO -->
                <div class="print-col print-col-1">
                    <div class="print-card-title">
                        <span>Resumo do Entorno</span>
                        <span class="badge">${emps.size === 1 ? [...emps][0] : 'Consolidado'}</span>
                    </div>
                    <div class="print-kpi-stack">
                        <div class="print-kpi-box main-kpi">
                            <div>
                                <div class="print-kpi-label">Equipamentos Publicos</div>
                                <div class="print-kpi-sub">Total Mapeado no Raio</div>
                            </div>
                            <div class="print-kpi-val">${totalEquipamentos.toLocaleString('pt-BR')}</div>
                        </div>
                        <div class="print-kpi-box">
                            <div>
                                <div class="print-kpi-label">Empreendimento</div>
                                <div class="print-kpi-sub">${empLabel}</div>
                            </div>
                            <div style="font-size: 20px; font-weight: 700; color: #008f97;"><i class="fa-solid fa-hotel"></i></div>
                        </div>
                        <div class="print-kpi-box">
                            <div>
                                <div class="print-kpi-label">Municipio / Regional</div>
                                <div class="print-kpi-sub">${munLabel} - ${regLabel}</div>
                            </div>
                            <div style="font-size: 20px; font-weight: 700; color: #0284c7;"><i class="fa-solid fa-city"></i></div>
                        </div>
                    </div>
                </div>

                <!-- COLUNA 2: DISTRIBUICAO POR CATEGORIA -->
                <div class="print-col print-col-2">
                    <div class="print-card-title">
                        <span>Equipamentos por Categoria</span>
                        <span style="font-size:15px; font-weight:700; color:#567F84;">${totalEquipamentos} Mapeados</span>
                    </div>
                    <div class="print-category-grid-compact">
                        ${categoryListHtml}
                    </div>
                </div>

                <!-- COLUNA 3: LEGENDA CARTOGRAFICA -->
                <div class="print-col print-col-3">
                    <div class="print-card-title">
                        <span>Convencoes Cartograficas</span>
                    </div>
                    <div class="print-legend-grid-compact">
                        ${legendItemsHtml}
                    </div>
                </div>
            `;
        }
    }

    // ==========================================================================
    // 7. LISTENERS E EVENTOS DO SISTEMA
    // ==========================================================================
    function setupEventListeners() {
        // Toggle Sidebar
        const btnToggleSidebar = document.getElementById('btnToggleSidebar');
        const sidebar = document.getElementById('sidebar');
        const toggleIcon = document.getElementById('toggleIcon');
        if (btnToggleSidebar && sidebar) {
            btnToggleSidebar.addEventListener('click', () => {
                sidebar.classList.toggle('collapsed');
                if (toggleIcon) {
                    toggleIcon.className = sidebar.classList.contains('collapsed') 
                        ? 'fa-solid fa-chevron-right' 
                        : 'fa-solid fa-chevron-left';
                }
            });
        }

        // Select Regional
        const selRegional = document.getElementById('selectRegional');
        if (selRegional) {
            selRegional.addEventListener('change', () => {
                state.activeFilters.regional = selRegional.value;
                state.activeFilters.municipio = 'ALL';
                state.activeFilters.empreendimento = 'ALL';
                populateDropdowns();
                applyFilters();
                zoomToActiveEmpreendimento();
            });
        }

        // Select Municipio
        const selMunicipio = document.getElementById('selectMunicipio');
        if (selMunicipio) {
            selMunicipio.addEventListener('change', () => {
                state.activeFilters.municipio = selMunicipio.value;
                state.activeFilters.empreendimento = 'ALL';
                populateDropdowns();
                applyFilters();
                zoomToActiveEmpreendimento();
            });
        }

        // Select Empreendimento
        const selEmpreendimento = document.getElementById('selectEmpreendimento');
        if (selEmpreendimento) {
            selEmpreendimento.addEventListener('change', () => {
                state.activeFilters.empreendimento = selEmpreendimento.value;
                applyFilters();
                zoomToActiveEmpreendimento();
            });
        }

        // Botao Zoom Empreendimento
        const btnZoomEmp = document.getElementById('btnZoomEmp');
        if (btnZoomEmp) {
            btnZoomEmp.addEventListener('click', () => zoomToActiveEmpreendimento([20, 20]));
        }

        // Busca em Tempo Real
        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            let debounceTimer;
            searchInput.addEventListener('input', (e) => {
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => {
                    state.activeFilters.search = e.target.value;
                    applyFilters();
                }, 250);
            });
        }

        // Resetar Filtros
        const btnReset = document.getElementById('btnResetFilters');
        if (btnReset) {
            btnReset.addEventListener('click', () => {
                state.activeFilters.regional = 'ALL';
                state.activeFilters.municipio = 'ALL';
                state.activeFilters.empreendimento = 'ALL';
                state.activeFilters.search = '';
                state.activeFilters.categories = new Set(Object.keys(CONFIG.categories));

                if (selRegional) selRegional.value = 'ALL';
                if (selMunicipio) selMunicipio.value = 'ALL';
                if (selEmpreendimento) selEmpreendimento.value = 'ALL';
                if (searchInput) searchInput.value = '';

                populateDropdowns();
                renderCategoryFilterCheckboxes();
                applyFilters();
                
                // Reseta visualizacao para SP
                state.map.setView([-23.5505, -46.6333], 10);
                showToast('Filtros resetados para a visao consolidada.', 'info');
            });
        }

        // Selecionar Todas / Limpar Categorias
        const btnSelectAllCats = document.getElementById('btnSelectAllCats');
        if (btnSelectAllCats) {
            btnSelectAllCats.addEventListener('click', () => {
                state.activeFilters.categories = new Set(Object.keys(CONFIG.categories));
                renderCategoryFilterCheckboxes();
                applyFilters();
            });
        }

        const btnClearAllCats = document.getElementById('btnClearAllCats');
        if (btnClearAllCats) {
            btnClearAllCats.addEventListener('click', () => {
                state.activeFilters.categories.clear();
                renderCategoryFilterCheckboxes();
                applyFilters();
            });
        }

        // Toggle Cluster
        const toggleClustering = document.getElementById('toggleClustering');
        if (toggleClustering) {
            toggleClustering.addEventListener('change', (e) => {
                state.activeFilters.clustering = e.target.checked;
                renderMarkers();
            });
        }

        // Camadas de Referencia
        const toggleEmps = document.getElementById('toggleEmpreendimentosLayer');
        if (toggleEmps) {
            toggleEmps.addEventListener('change', (e) => {
                if (e.target.checked) state.empreendimentosLayer.addTo(state.map);
                else state.map.removeLayer(state.empreendimentosLayer);
            });
        }

        const toggleLimites = document.getElementById('toggleLimitesAreas');
        if (toggleLimites) {
            toggleLimites.addEventListener('change', (e) => {
                if (e.target.checked) state.limitesLayer.addTo(state.map);
                else state.map.removeLayer(state.limitesLayer);
            });
        }

        const toggleMun = document.getElementById('toggleMunicipiosLayer');
        if (toggleMun) {
            toggleMun.addEventListener('change', (e) => {
                if (!state.municipiosLayer) return;
                if (e.target.checked) state.municipiosLayer.addTo(state.map);
                else state.map.removeLayer(state.municipiosLayer);
            });
        }

        const toggleReg = document.getElementById('toggleRegionaisLayer');
        if (toggleReg) {
            toggleReg.addEventListener('change', (e) => {
                if (!state.regionaisLayer) return;
                if (e.target.checked) state.regionaisLayer.addTo(state.map);
                else state.map.removeLayer(state.regionaisLayer);
            });
        }

        // Toggle Legenda Header
        const legendHeader = document.getElementById('legendHeaderToggle');
        const legendItems = document.getElementById('legendContainer');
        const legendIcon = document.getElementById('legendToggleIcon');
        if (legendHeader && legendItems) {
            legendHeader.addEventListener('click', () => {
                legendItems.classList.toggle('collapsed');
                if (legendIcon) {
                    legendIcon.className = legendItems.classList.contains('collapsed')
                        ? 'fa-solid fa-chevron-up'
                        : 'fa-solid fa-chevron-down';
                }
            });
        }

        // Modal de Estatisticas
        const btnOpenStats = document.getElementById('btnOpenStats');
        const btnCloseStats = document.getElementById('btnCloseStats');
        const statsModal = document.getElementById('statsModal');
        if (btnOpenStats && statsModal) {
            btnOpenStats.addEventListener('click', () => {
                updateStatistics();
                statsModal.classList.add('active');
            });
        }
        if (btnCloseStats && statsModal) {
            btnCloseStats.addEventListener('click', () => statsModal.classList.remove('active'));
        }
        if (statsModal) {
            statsModal.addEventListener('click', (e) => {
                if (e.target === statsModal) statsModal.classList.remove('active');
            });
        }

        // Modal de Exportacao
        const btnExport = document.getElementById('btnExport');
        const btnCloseExport = document.getElementById('btnCloseExport');
        const btnCancelExport = document.getElementById('btnCancelExport');
        const exportModal = document.getElementById('exportModal');
        const btnConfirmExport = document.getElementById('btnConfirmExport');

        if (btnExport && exportModal) {
            btnExport.addEventListener('click', () => {
                setupExportModal();
                exportModal.classList.add('active');
            });
        }
        if (btnCloseExport && exportModal) {
            btnCloseExport.addEventListener('click', () => exportModal.classList.remove('active'));
        }
        if (btnCancelExport && exportModal) {
            btnCancelExport.addEventListener('click', () => exportModal.classList.remove('active'));
        }
        if (exportModal) {
            exportModal.addEventListener('click', (e) => {
                if (e.target === exportModal) exportModal.classList.remove('active');
            });
        }

        // Alternancia de Formato no Modal de Exportacao (PDF / PNG)
        document.querySelectorAll('.export-format-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.export-format-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
            });
        });

        // Botao Gerar Exportacao
        if (btnConfirmExport) {
            btnConfirmExport.addEventListener('click', executeMapExport);
        }

        // Drag & Drop Camadas Externas
        setupDragAndDrop();
    }

    // ==========================================================================
    // 8. DRAG & DROP DE CAMADAS DO USUARIO
    // ==========================================================================
    function setupDragAndDrop() {
        const dropzone = document.getElementById('dropzone');
        const fileInput = document.getElementById('fileInput');

        if (!dropzone || !fileInput) return;

        dropzone.addEventListener('click', () => fileInput.click());

        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.style.borderColor = 'var(--primary)';
        });

        dropzone.addEventListener('dragleave', () => {
            dropzone.style.borderColor = '';
        });

        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.style.borderColor = '';
            if (e.dataTransfer.files.length > 0) {
                handleUploadedFile(e.dataTransfer.files[0]);
            }
        });

        fileInput.addEventListener('change', (e) => {
            if (e.target.files.length > 0) {
                handleUploadedFile(e.target.files[0]);
            }
        });
    }

    async function handleUploadedFile(file) {
        const ext = file.name.split('.').pop().toLowerCase();
        showToast(`Carregando camada "${file.name}"...`, 'info');

        try {
            let geojson = null;

            if (ext === 'geojson' || ext === 'json') {
                const text = await file.text();
                geojson = JSON.parse(text);
            } else if (ext === 'kml') {
                const text = await file.text();
                const dom = new DOMParser().parseFromString(text, 'text/xml');
                geojson = toGeoJSON.kml(dom);
            } else if (ext === 'kmz') {
                const zip = await JSZip.loadAsync(file);
                const kmlFile = Object.values(zip.files).find(f => f.name.toLowerCase().endsWith('.kml'));
                if (!kmlFile) throw new Error('Nenhum arquivo doc.kml encontrado no KMZ');
                const text = await kmlFile.async('text');
                const dom = new DOMParser().parseFromString(text, 'text/xml');
                geojson = toGeoJSON.kml(dom);
            } else {
                throw new Error('Formato nao suportado. Use .geojson, .kml ou .kmz');
            }

            if (!geojson || !geojson.features) throw new Error('GeoJSON invalido ou vazio');

            const layerId = 'user_layer_' + Date.now();
            const color = '#' + Math.floor(Math.random()*16777215).toString(16);

            const userGeoLayer = L.geoJSON(geojson, {
                style: { color: color, weight: 3, fillOpacity: 0.2 },
                pointToLayer: (f, latlng) => L.circleMarker(latlng, { radius: 6, color: color, fillOpacity: 0.8 })
            }).addTo(state.map);

            state.userLayers.push({
                id: layerId,
                name: file.name,
                layer: userGeoLayer,
                visible: true,
                color: color
            });

            renderUserLayersList();

            // Zoom na nova camada
            const bounds = userGeoLayer.getBounds();
            if (bounds.isValid()) {
                state.map.fitBounds(bounds, { padding: [30, 30] });
            }

            showToast(`Camada "${file.name}" adicionada com sucesso!`, 'success');

        } catch (err) {
            console.error('[Upload Layer]', err);
            showToast(`Erro ao carregar arquivo: ${err.message}`, 'error');
        }
    }

    function renderUserLayersList() {
        const container = document.getElementById('userLayersContainer');
        if (!container) return;
        container.innerHTML = '';

        state.userLayers.forEach(ul => {
            const row = document.createElement('div');
            row.style.display = 'flex';
            row.style.alignItems = 'center';
            row.style.justifyContent = 'space-between';
            row.style.background = 'rgba(16, 78, 82, 0.4)';
            row.style.padding = '6px 10px';
            row.style.borderRadius = '6px';
            row.style.border = '1px solid var(--border-color)';

            row.innerHTML = `
                <div style="display: flex; align-items: center; gap: 8px; overflow: hidden;">
                    <input type="checkbox" ${ul.visible ? 'checked' : ''} style="cursor: pointer;">
                    <span style="width: 10px; height: 10px; border-radius: 50%; background: ${ul.color}; flex-shrink: 0;"></span>
                    <span style="font-size: 0.78rem; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 180px;">${ul.name}</span>
                </div>
                <button class="btn-micro" style="color: #ef4444; border: none; background: transparent; cursor: pointer;" title="Remover Camada">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            `;

            const chk = row.querySelector('input[type="checkbox"]');
            chk.addEventListener('change', (e) => {
                ul.visible = e.target.checked;
                if (ul.visible) state.map.addLayer(ul.layer);
                else state.map.removeLayer(ul.layer);
            });

            const btnDel = row.querySelector('button');
            btnDel.addEventListener('click', () => {
                state.map.removeLayer(ul.layer);
                state.userLayers = state.userLayers.filter(l => l.id !== ul.id);
                renderUserLayersList();
            });

            container.appendChild(row);
        });
    }

    // ==========================================================================
    // 9. HELPER DE NOTIFICACAO (TOAST)
    // ==========================================================================
    function showToast(msg, type = 'info') {
        const toast = document.getElementById('toast');
        const toastMsg = document.getElementById('toastMessage');
        if (!toast || !toastMsg) return;

        toastMsg.textContent = msg;
        toast.className = 'toast show';
        
        if (type === 'success') toast.style.borderColor = '#10b981';
        else if (type === 'error') toast.style.borderColor = '#ef4444';
        else toast.style.borderColor = '#008f97';

        setTimeout(() => {
            toast.className = 'toast';
        }, 4000);
    }
});