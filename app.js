/**
 * Logica Principal do WebGIS CDHU - Equipamentos Publicos
 * Recursos:
 * - Menu suspenso (+) Cadastrar: Novo Equipamento Publico ou Novo Empreendimento CDHU
 * - Cadastro de Novos Empreendimentos com geracao automatica de buffer (raio 2.500m)
 * - Filtragem multidimensional (Regional, Municipio, Empreendimento, Categorias, Busca Textual)
 * - Cadastro, Edicao, Movimentacao e Exclusao de equipamentos publicos com confirmacao
 * - Geocodificacao de endereco (Nominatim OSM)
 * - Exportacao de prancha A4 em altissima resolucao (600 DPI / 1:1 Aspect Ratio) sem rotulos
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
        
        // Modo de Posicionamento / Movimentacao no Mapa
        pickerMarker: null,
        pickingMode: false,
        movingTargetUid: null,
        pickingTargetType: 'EQUIPMENT', // 'EQUIPMENT' ou 'EMPREENDIMENTO'
        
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
    setupCadastroDropdown();
    setupAddEquipmentModal();
    setupAddEmpreendimentoModal();
    loadData();

    // ==========================================================================
    // 1. INICIALIZACAO DO MAPA E BASEMAPS
    // ==========================================================================
    function initMap() {
        state.map = L.map('map', {
            center: [-23.5505, -46.6333],
            zoom: 10,
            zoomControl: false,
            preferCanvas: true
        });

        L.control.zoom({ position: 'topright' }).addTo(state.map);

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

        // Listener de clique no mapa para posicionamento/movimentacao
        state.map.on('click', (e) => {
            if (state.pickingMode) {
                updatePickerMarkerPosition(e.latlng.lat, e.latlng.lng);
            }
        });

        // Basemaps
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
            // 1. Limites de Entorno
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

            // 2. Empreendimentos CDHU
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

            // 3. Camadas de Contexto
            loadReferenceLayers();

            // 4. Equipamentos Publicos
            const response = await fetch(CONFIG.dataPath.equipamentos + '?t=' + Date.now());
            if (!response.ok) throw new Error('Nao foi possivel ler o arquivo equipamentos_areas.geojson');
            
            state.rawEquipamentos = await response.json();

            // Atribui UIDs estaveis
            state.rawEquipamentos.features.forEach((f, idx) => {
                if (!f.properties) f.properties = {};
                if (!f.properties._uid) {
                    f.properties._uid = f.properties.id_custom || `eqp_${idx}_${f.properties.nome_eqp || ''}`;
                }
            });

            // 5. Mescla modificacoes do LocalStorage
            mergeLocalStorageData();
            
            // Popula os seletores de filtros
            populateDropdowns();
            renderCategoryFilterCheckboxes();
            renderMapLegend();
            populateAddEquipmentEmpreendimentos();
            
            // Aplica filtros e renderiza
            applyFilters();
            
            showToast(`Carregados ${state.rawEquipamentos.features.length} equipamentos publicos consolidados da CDHU!`, 'success');

        } catch (err) {
            console.error('[WebGIS] Erro critico ao carregar dados:', err);
            showToast('Erro ao carregar dados do GeoJSON. Verifique a pasta local.', 'error');
        }
    }

    function mergeLocalStorageData() {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;

        try {
            // Remove UIDs excluidos localmente
            const deletedUids = JSON.parse(localStorage.getItem('cdhu_deleted_uids') || '[]');
            if (deletedUids.length > 0) {
                const delSet = new Set(deletedUids);
                state.rawEquipamentos.features = state.rawEquipamentos.features.filter(f => !delSet.has(f.properties._uid));
            }

            // Mescla equipamentos adicionados
            const stored = localStorage.getItem('cdhu_custom_equipamentos');
            if (stored) {
                const customList = JSON.parse(stored);
                if (Array.isArray(customList) && customList.length > 0) {
                    const existingIds = new Set(state.rawEquipamentos.features.map(f => f.properties._uid));

                    customList.forEach(cf => {
                        if (cf && cf.properties) {
                            if (!cf.properties._uid) cf.properties._uid = cf.properties.id_custom || `custom_${Date.now()}_${Math.random()}`;
                            if (!existingIds.has(cf.properties._uid)) {
                                state.rawEquipamentos.features.push(cf);
                                existingIds.add(cf.properties._uid);
                            }
                        }
                    });
                }
            }

            // Mescla empreendimentos adicionados
            const storedEmps = localStorage.getItem('cdhu_custom_empreendimentos');
            if (storedEmps) {
                const customEmps = JSON.parse(storedEmps);
                if (Array.isArray(customEmps) && state.rawEmpreendimentos) {
                    const existingEmpNames = new Set(state.rawEmpreendimentos.features.map(f => f.properties && f.properties.Name));
                    customEmps.forEach(ef => {
                        if (ef && ef.properties && ef.properties.Name && !existingEmpNames.has(ef.properties.Name)) {
                            state.rawEmpreendimentos.features.push(ef);
                            state.empreendimentoGeomMap.set(ef.properties.Name, ef);
                            existingEmpNames.add(ef.properties.Name);
                        }
                    });
                }
            }

            // Mescla limites customizados
            const storedLimites = localStorage.getItem('cdhu_custom_limites');
            if (storedLimites) {
                const customLims = JSON.parse(storedLimites);
                if (Array.isArray(customLims) && state.rawLimites) {
                    const existingLimNames = new Set(state.rawLimites.features.map(f => f.properties && f.properties.Name));
                    customLims.forEach(lf => {
                        if (lf && lf.properties && lf.properties.Name && !existingLimNames.has(lf.properties.Name)) {
                            state.rawLimites.features.push(lf);
                            state.limiteGeomMap.set(lf.properties.Name, lf);
                            existingLimNames.add(lf.properties.Name);
                        }
                    });
                }
            }

            // Aplica modificacoes editadas salvas localmente
            const editedMap = JSON.parse(localStorage.getItem('cdhu_edited_equipamentos') || '{}');
            Object.keys(editedMap).forEach(uid => {
                const editedData = editedMap[uid];
                const feat = state.rawEquipamentos.features.find(f => f.properties._uid === uid);
                if (feat) {
                    if (editedData.properties) Object.assign(feat.properties, editedData.properties);
                    if (editedData.coordinates) feat.geometry.coordinates = editedData.coordinates;
                }
            });

        } catch (e) {
            console.warn('[WebGIS Storage] Erro ao recuperar modificacoes locais:', e);
        }
    }

    async function loadReferenceLayers() {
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
    // 3. DROPDOWN DE CADASTRO (+) CADASTRAR
    // ==========================================================================
    function setupCadastroDropdown() {
        const btnCadastrar = document.getElementById('btnOpenCadastrar');
        const menu = document.getElementById('dropdownCadastroMenu');
        const arrow = document.getElementById('arrowCadastrar');
        const menuEqp = document.getElementById('menuCadastrarEquipamento');
        const menuEmp = document.getElementById('menuCadastrarEmpreendimento');

        if (!btnCadastrar || !menu) return;

        const toggleDropdown = (e) => {
            e.stopPropagation();
            const isOpen = menu.classList.toggle('show');
            if (arrow) arrow.style.transform = isOpen ? 'rotate(180deg)' : 'rotate(0deg)';
        };

        const closeDropdown = () => {
            menu.classList.remove('show');
            if (arrow) arrow.style.transform = 'rotate(0deg)';
        };

        btnCadastrar.addEventListener('click', toggleDropdown);

        if (menuEqp) {
            menuEqp.addEventListener('click', () => {
                closeDropdown();
                openCreateEquipmentModal();
            });
        }

        if (menuEmp) {
            menuEmp.addEventListener('click', () => {
                closeDropdown();
                openCreateEmpreendimentoModal();
            });
        }

        document.addEventListener('click', (e) => {
            if (!menu.contains(e.target) && !btnCadastrar.contains(e.target)) {
                closeDropdown();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeDropdown();
        });
    }

    // ==========================================================================
    // 4. POVOAMENTO DOS DROPDOWNS E FILTROS DINAMICOS
    // ==========================================================================
    function populateDropdowns() {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;

        const selRegional = document.getElementById('selectRegional');
        const selMunicipio = document.getElementById('selectMunicipio');
        const selEmpreendimento = document.getElementById('selectEmpreendimento');

        const currentRegional = selRegional ? selRegional.value : 'ALL';
        const currentMun = selMunicipio ? selMunicipio.value : 'ALL';
        const currentEmp = selEmpreendimento ? selEmpreendimento.value : 'ALL';

        // 1. Regionais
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

        // 2. Municipios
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

        // 3. Empreendimentos
        const empreendimentos = new Set();
        state.rawEquipamentos.features.forEach(f => {
            const props = f.properties || {};
            const regMatch = currentRegional === 'ALL' || String(props.reg_cdhu).trim() === currentRegional;
            const munMatch = currentMun === 'ALL' || String(props.nm_mun).trim() === currentMun;
            if (regMatch && munMatch && props.nome_emp) {
                empreendimentos.add(String(props.nome_emp).trim());
            }
        });

        if (state.rawEmpreendimentos && state.rawEmpreendimentos.features) {
            state.rawEmpreendimentos.features.forEach(f => {
                const name = f.properties && (f.properties.Name || f.properties.name || f.properties.NOME);
                if (name) empreendimentos.add(String(name).trim());
            });
        }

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

    function populateAddEquipmentEmpreendimentos() {
        const addEqpSelect = document.getElementById('addEqpEmpreendimento');
        if (!addEqpSelect) return;

        const currentVal = addEqpSelect.value;
        addEqpSelect.innerHTML = '<option value="" disabled selected>Selecione o Empreendimento CDHU...</option>';

        const emps = new Set();
        if (state.rawEmpreendimentos && state.rawEmpreendimentos.features) {
            state.rawEmpreendimentos.features.forEach(f => {
                const name = f.properties && (f.properties.Name || f.properties.name || f.properties.NOME);
                if (name) emps.add(String(name).trim());
            });
        }
        if (state.rawEquipamentos && state.rawEquipamentos.features) {
            state.rawEquipamentos.features.forEach(f => {
                const name = f.properties && f.properties.nome_emp;
                if (name) emps.add(String(name).trim());
            });
        }

        [...emps].sort().forEach(e => {
            const opt = document.createElement('option');
            opt.value = e;
            opt.textContent = e;
            if (e === currentVal) opt.selected = true;
            addEqpSelect.appendChild(opt);
        });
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
    // 5. APLICACAO DOS FILTROS E RENDERIZACAO DOS MARCADORES
    // ==========================================================================
    function applyFilters() {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;

        const { regional, municipio, empreendimento, categories, search } = state.activeFilters;
        const searchTerms = search ? search.toLowerCase().trim() : '';

        const categoryCounts = {};
        Object.keys(CONFIG.categories).forEach(k => { categoryCounts[k] = 0; });

        state.filteredFeatures = state.rawEquipamentos.features.filter(f => {
            const props = f.properties || {};
            const cat = props.categoria || 'Nao Categorizado';
            const reg = props.reg_cdhu || '';
            const mun = props.nm_mun || '';
            const emp = props.nome_emp || '';
            const nomeEqp = props.nome_eqp || '';

            if (regional !== 'ALL' && reg !== regional) return false;
            if (municipio !== 'ALL' && mun !== municipio) return false;
            if (empreendimento !== 'ALL' && emp !== empreendimento) return false;

            if (searchTerms) {
                const combined = `${nomeEqp} ${cat} ${emp} ${mun} ${reg}`.toLowerCase();
                if (!combined.includes(searchTerms)) return false;
            }

            if (categoryCounts[cat] !== undefined) {
                categoryCounts[cat]++;
            }

            if (!categories.has(cat)) return false;

            return true;
        });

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

        renderMarkers();
        renderEmpreendimentosMarkers();
        renderEmpreendimentoHighlight();
        updateStatistics();
    }

    function renderMarkers() {
        state.markersClusterGroup.clearLayers();
        state.markersSimpleGroup.clearLayers();
        if (state.map.hasLayer(state.markersClusterGroup)) state.map.removeLayer(state.markersClusterGroup);
        if (state.map.hasLayer(state.markersSimpleGroup)) state.map.removeLayer(state.markersSimpleGroup);

        const markers = [];

        state.filteredFeatures.forEach(f => {
            if (!f.geometry || !f.geometry.coordinates) return;
            const coords = f.geometry.coordinates;
            const lat = coords[1];
            const lng = coords[0];

            if (isNaN(lat) || isNaN(lng)) return;

            const props = f.properties || {};
            const uid = props._uid;
            const cat = props.categoria || 'Nao Categorizado';
            const catCfg = CONFIG.categories[cat] || {
                color: '#38bdf8',
                border: '#0284c7',
                icon: 'fa-location-dot',
                label: cat
            };

            const isCustom = props.id_custom || props.origem === 'USUARIO';

            const customIcon = L.divIcon({
                className: 'custom-eqp-pin-wrapper',
                html: `
                    <div class="custom-eqp-pin" style="background: ${catCfg.color}; border: 2px solid ${isCustom ? '#facc15' : '#ffffff'}; width: 28px; height: 28px; ${isCustom ? 'box-shadow: 0 0 16px rgba(250, 204, 21, 0.9);' : ''}">
                        <i class="fa-solid ${catCfg.icon}"></i>
                    </div>
                `,
                iconSize: [28, 28],
                iconAnchor: [14, 14],
                popupAnchor: [0, -15]
            });

            const marker = L.marker([lat, lng], { icon: customIcon });

            // Popup Rico com Acoes de Editar, Mover e Excluir
            const popupHtml = `
                <div class="popup-container" id="popup_${uid}">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 6px;">
                        <span class="popup-category-badge" style="background: ${catCfg.color};">
                            <i class="fa-solid ${catCfg.icon}"></i> ${catCfg.label}
                        </span>
                        ${isCustom ? '<span style="background: #f59e0b; color: #000; font-size: 0.68rem; font-weight: 800; padding: 2px 6px; border-radius: 4px;"><i class="fa-solid fa-user-pen"></i> Adicionado</span>' : ''}
                    </div>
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

                    <!-- BOTOES DE ACAO: EDITAR, MOVER, EXCLUIR -->
                    <div class="popup-actions">
                        <button class="btn-popup-action btn-popup-edit" data-uid="${uid}" style="background: rgba(56, 189, 248, 0.2); border: 1px solid #38bdf8; color: #38bdf8;" title="Editar informacoes deste equipamento">
                            <i class="fa-solid fa-pen"></i> Editar
                        </button>
                        <button class="btn-popup-action btn-popup-move" data-uid="${uid}" style="background: rgba(245, 158, 11, 0.2); border: 1px solid #f59e0b; color: #f59e0b;" title="Mover posicao no mapa">
                            <i class="fa-solid fa-arrows-up-down-left-right"></i> Mover
                        </button>
                        <button class="btn-popup-action btn-popup-delete" data-uid="${uid}" style="background: rgba(239, 68, 68, 0.2); border: 1px solid #ef4444; color: #ef4444;" title="Excluir este equipamento">
                            <i class="fa-solid fa-trash-can"></i> Excluir
                        </button>
                    </div>
                </div>
            `;

            marker.bindPopup(popupHtml, { maxWidth: 320 });
            marker.bindTooltip(props.nome_eqp || catCfg.label, {
                direction: 'top',
                offset: [0, -15],
                className: 'eqp-tooltip'
            });

            marker.on('popupopen', () => {
                const popContainer = document.getElementById(`popup_${uid}`);
                if (popContainer) {
                    const btnEdit = popContainer.querySelector('.btn-popup-edit');
                    const btnMove = popContainer.querySelector('.btn-popup-move');
                    const btnDel = popContainer.querySelector('.btn-popup-delete');

                    if (btnEdit) {
                        btnEdit.addEventListener('click', (e) => {
                            e.stopPropagation();
                            marker.closePopup();
                            openEditEquipmentModal(uid);
                        });
                    }

                    if (btnMove) {
                        btnMove.addEventListener('click', (e) => {
                            e.stopPropagation();
                            marker.closePopup();
                            startMoveEquipmentDirectly(uid);
                        });
                    }

                    if (btnDel) {
                        btnDel.addEventListener('click', (e) => {
                            e.stopPropagation();
                            marker.closePopup();
                            confirmDeleteEquipment(uid);
                        });
                    }
                }
            });

            markers.push(marker);
        });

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

        const { empreendimento } = state.activeFilters;

        state.rawEmpreendimentos.features.forEach(f => {
            if (!f.geometry || !f.geometry.coordinates) return;
            const coords = f.geometry.coordinates;
            const lng = coords[0];
            const lat = coords[1];
            if (isNaN(lat) || isNaN(lng)) return;

            const name = f.properties && (f.properties.Name || f.properties.name || f.properties.NOME);
            const cleanName = name ? String(name).trim() : 'Empreendimento CDHU';

            if (empreendimento !== 'ALL' && cleanName !== empreendimento) {
                return;
            }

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
        
        if (state.filteredFeatures.length > 0) {
            const group = state.activeFilters.clustering ? state.markersClusterGroup : state.markersSimpleGroup;
            const bounds = group.getBounds();
            if (bounds.isValid()) {
                state.map.fitBounds(bounds, { padding: customPadding, maxZoom: 18, animate: false });
            }
        }
    }

    // ==========================================================================
    // 6. PAINEL DE ESTATISTICAS E GRAFICOS (CHART.JS)
    // ==========================================================================
    function updateStatistics() {
        const total = state.filteredFeatures.length;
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
    // 7. MODAL DE CONFIRMACAO GLOBAL (PROMISE-BASED)
    // ==========================================================================
    function showConfirmDialog({ title, message, detailsHtml, confirmText, cancelText, confirmBtnClass }) {
        return new Promise((resolve) => {
            const confirmModal = document.getElementById('confirmModal');
            const titleEl = document.getElementById('confirmModalTitle');
            const msgEl = document.getElementById('confirmModalMessage');
            const detailsEl = document.getElementById('confirmModalDetails');
            const btnAccept = document.getElementById('btnAcceptConfirm');
            const btnCancel = document.getElementById('btnCancelConfirm');
            const btnClose = document.getElementById('btnCloseConfirm');

            if (!confirmModal) {
                resolve(window.confirm(message || 'Deseja realmente salvar as alteracoes?'));
                return;
            }

            titleEl.innerHTML = title || '<i class="fa-solid fa-triangle-exclamation" style="color: #f59e0b;"></i> Confirmar Modificacao';
            msgEl.textContent = message || 'Deseja realmente salvar as alteracoes?';

            if (detailsHtml) {
                detailsEl.innerHTML = detailsHtml;
                detailsEl.style.display = 'block';
            } else {
                detailsEl.style.display = 'none';
            }

            if (confirmText) btnAccept.innerHTML = `<i class="fa-solid fa-check"></i> ${confirmText}`;
            else btnAccept.innerHTML = '<i class="fa-solid fa-check"></i> Sim, Salvar Alteracoes';

            if (cancelText) btnCancel.textContent = cancelText;
            else btnCancel.textContent = 'Nao, Cancelar';

            if (confirmBtnClass) {
                btnAccept.className = `btn-header ${confirmBtnClass}`;
            } else {
                btnAccept.className = 'btn-header btn-primary';
            }

            const cleanup = () => {
                confirmModal.classList.remove('active');
                btnAccept.onclick = null;
                btnCancel.onclick = null;
                btnClose.onclick = null;
            };

            btnAccept.onclick = () => { cleanup(); resolve(true); };
            btnCancel.onclick = () => { cleanup(); resolve(false); };
            btnClose.onclick = () => { cleanup(); resolve(false); };

            confirmModal.classList.add('active');
        });
    }

    // ==========================================================================
    // 8. CADASTRO / EDICAO / MOVIMENTACAO / EXCLUSAO DE EQUIPAMENTOS
    // ==========================================================================
    function openCreateEquipmentModal() {
        const modal = document.getElementById('addEquipmentModal');
        const modalTitle = document.getElementById('addEqpModalTitle');
        const btnSave = document.getElementById('btnSaveEquipment');
        const inputUid = document.getElementById('addEqpUid');
        const inputNome = document.getElementById('addEqpNome');
        const selectCat = document.getElementById('addEqpCategoria');
        const selectEmp = document.getElementById('addEqpEmpreendimento');
        const inputLat = document.getElementById('addEqpLat');
        const inputLng = document.getElementById('addEqpLng');
        const inputAddress = document.getElementById('addEqpSearchAddress');

        populateAddEquipmentEmpreendimentos();
        if (inputUid) inputUid.value = '';
        if (inputNome) inputNome.value = '';
        if (selectCat) selectCat.value = '';
        if (inputLat) inputLat.value = '';
        if (inputLng) inputLng.value = '';
        if (inputAddress) inputAddress.value = '';
        if (modalTitle) modalTitle.innerHTML = '<i class="fa-solid fa-plus-circle" style="color: #10b981;"></i> <span>Cadastrar Novo Equipamento Publico</span>';
        if (btnSave) btnSave.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar Equipamento';

        if (state.activeFilters.empreendimento !== 'ALL' && selectEmp) {
            selectEmp.value = state.activeFilters.empreendimento;
        }

        if (modal) modal.classList.add('active');
    }

    function setupAddEquipmentModal() {
        const modal = document.getElementById('addEquipmentModal');
        const btnClose = document.getElementById('btnCloseAddEquipment');
        const btnCancel = document.getElementById('btnCancelAddEquipment');
        const btnSave = document.getElementById('btnSaveEquipment');
        const btnExportGeojson = document.getElementById('btnExportCustomGeojson');

        const inputUid = document.getElementById('addEqpUid');
        const inputAddress = document.getElementById('addEqpSearchAddress');
        const btnGeocode = document.getElementById('btnGeocodeAddress');
        const addressResults = document.getElementById('addressSearchResults');
        const btnPickMap = document.getElementById('btnPickOnMap');
        const mapPickingBar = document.getElementById('mapPickingBar');
        const btnConfirmPicked = document.getElementById('btnConfirmPickedLocation');

        const inputLat = document.getElementById('addEqpLat');
        const inputLng = document.getElementById('addEqpLng');
        const selectEmp = document.getElementById('addEqpEmpreendimento');
        const inputNome = document.getElementById('addEqpNome');
        const selectCat = document.getElementById('addEqpCategoria');

        if (!modal) return;

        const closeModal = () => {
            modal.classList.remove('active');
            if (addressResults) addressResults.style.display = 'none';
        };

        if (btnClose) btnClose.addEventListener('click', closeModal);
        if (btnCancel) btnCancel.addEventListener('click', closeModal);

        if (selectEmp) {
            selectEmp.addEventListener('change', () => {
                const empName = selectEmp.value;
                if (!inputLat.value || !inputLng.value) {
                    const empFeat = state.empreendimentoGeomMap.get(empName);
                    if (empFeat && empFeat.geometry && empFeat.geometry.coordinates) {
                        const coords = empFeat.geometry.coordinates;
                        inputLng.value = coords[0].toFixed(5);
                        inputLat.value = coords[1].toFixed(5);
                    }
                }
            });
        }

        // Geocodificacao de Endereco para Equipamento
        async function performGeocoding() {
            const query = inputAddress ? inputAddress.value.trim() : '';
            if (!query) {
                showToast('Digite um endereco para buscar.', 'info');
                return;
            }

            btnGeocode.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Buscando...';
            btnGeocode.disabled = true;

            try {
                const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=br&q=${encodeURIComponent(query)}`;
                const response = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
                const results = await response.json();

                if (!results || results.length === 0) {
                    showToast('Nenhum endereco encontrado para esta busca.', 'info');
                    if (addressResults) addressResults.style.display = 'none';
                    return;
                }

                if (addressResults) {
                    addressResults.innerHTML = '';
                    results.forEach(res => {
                        const item = document.createElement('div');
                        item.className = 'address-result-item';
                        item.innerHTML = `
                            <i class="fa-solid fa-location-dot"></i>
                            <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                <strong>${res.name || res.display_name.split(',')[0]}</strong>
                                <div style="font-size: 0.72rem; color: #94a3b8;">${res.display_name}</div>
                            </div>
                        `;

                        item.addEventListener('click', () => {
                            const lat = parseFloat(res.lat);
                            const lng = parseFloat(res.lon);

                            inputLat.value = lat.toFixed(5);
                            inputLng.value = lng.toFixed(5);
                            addressResults.style.display = 'none';

                            showToast('Endereco localizado! Coordenadas preenchidas.', 'success');
                            state.map.setView([lat, lng], 17);
                            updatePickerMarkerPosition(lat, lng);
                        });

                        addressResults.appendChild(item);
                    });
                    addressResults.style.display = 'flex';
                }

            } catch (err) {
                console.error('[Geocoding]', err);
                showToast('Erro ao consultar servico de busca de endereco.', 'error');
            } finally {
                btnGeocode.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Buscar';
                btnGeocode.disabled = false;
            }
        }

        if (btnGeocode) btnGeocode.addEventListener('click', performGeocoding);
        if (inputAddress) {
            inputAddress.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    performGeocoding();
                }
            });
        }

        // Posicionamento / Ajuste no Mapa
        if (btnPickMap) {
            btnPickMap.addEventListener('click', () => {
                modal.classList.remove('active');
                state.pickingTargetType = 'EQUIPMENT';
                if (mapPickingBar) {
                    mapPickingBar.querySelector('span').innerHTML = '<strong>Modo de Posicionamento:</strong> Clique no mapa ou arraste o marcador para a posicao exata do equipamento.';
                    mapPickingBar.style.display = 'flex';
                }
                state.pickingMode = true;

                let lat = parseFloat(inputLat.value);
                let lng = parseFloat(inputLng.value);

                if (isNaN(lat) || isNaN(lng)) {
                    const center = state.map.getCenter();
                    lat = center.lat;
                    lng = center.lng;
                    inputLat.value = lat.toFixed(5);
                    inputLng.value = lng.toFixed(5);
                }

                updatePickerMarkerPosition(lat, lng);
                state.map.setView([lat, lng], Math.max(state.map.getZoom(), 16));
                showToast('Clique no mapa ou arraste o marcador amarelo para ajustar o ponto.', 'info');
            });
        }

        if (btnConfirmPicked) {
            btnConfirmPicked.addEventListener('click', async () => {
                const isEmp = state.pickingTargetType === 'EMPREENDIMENTO';
                const inputL = document.getElementById(isEmp ? 'addEmpLat' : 'addEqpLat');
                const inputG = document.getElementById(isEmp ? 'addEmpLng' : 'addEqpLng');

                const lat = parseFloat(inputL ? inputL.value : '');
                const lng = parseFloat(inputG ? inputG.value : '');

                // Modo de movimentacao direta de equipamento existente
                if (state.movingTargetUid) {
                    const targetUid = state.movingTargetUid;
                    const feat = state.rawEquipamentos.features.find(f => f.properties._uid === targetUid);
                    
                    if (feat) {
                        const origCoords = feat.geometry.coordinates;
                        const confirmed = await showConfirmDialog({
                            title: '<i class="fa-solid fa-arrows-up-down-left-right" style="color: #f59e0b;"></i> Confirmar Nova Localizacao',
                            message: `Deseja realmente salvar a nova posicao do equipamento "${feat.properties.nome_eqp}"?`,
                            detailsHtml: `
                                <div><strong>Equipamento:</strong> ${feat.properties.nome_eqp}</div>
                                <div><strong>Empreendimento:</strong> ${feat.properties.nome_emp}</div>
                                <div><strong>Posicao Anterior:</strong> Lat ${origCoords[1].toFixed(5)}, Lng ${origCoords[0].toFixed(5)}</div>
                                <div><strong>Nova Posicao:</strong> <span style="color:#f59e0b; font-weight:700;">Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}</span></div>
                            `,
                            confirmText: 'Sim, Mover Equipamento'
                        });

                        if (confirmed) {
                            feat.geometry.coordinates = [lng, lat];
                            persistEquipmentEdit(targetUid, feat.properties, [lng, lat]);
                            applyFilters();
                            state.map.setView([lat, lng], 17);
                            showToast(`Equipamento "${feat.properties.nome_eqp}" movido com sucesso!`, 'success');
                        } else {
                            showToast('Movimentacao cancelada.', 'info');
                        }
                    }

                    state.movingTargetUid = null;
                    if (mapPickingBar) mapPickingBar.style.display = 'none';
                    state.pickingMode = false;
                    if (state.pickerMarker) {
                        state.map.removeLayer(state.pickerMarker);
                        state.pickerMarker = null;
                    }
                    return;
                }

                if (mapPickingBar) mapPickingBar.style.display = 'none';
                state.pickingMode = false;
                if (state.pickerMarker) {
                    state.map.removeLayer(state.pickerMarker);
                    state.pickerMarker = null;
                }

                if (isEmp) {
                    const empModal = document.getElementById('addEmpreendimentoModal');
                    if (empModal) empModal.classList.add('active');
                } else {
                    modal.classList.add('active');
                }
                showToast('Posicao definida! Complete os dados e confirme o cadastro.', 'success');
            });
        }

        // Salvar / Atualizar Equipamento com Confirmacao
        if (btnSave) {
            btnSave.addEventListener('click', async () => {
                const uid = inputUid ? inputUid.value.trim() : '';
                const isEditing = Boolean(uid);

                const nome = inputNome ? inputNome.value.trim() : '';
                const categoria = selectCat ? selectCat.value : '';
                const empreendimento = selectEmp ? selectEmp.value : '';
                const lat = parseFloat(inputLat ? inputLat.value : '');
                const lng = parseFloat(inputLng ? inputLng.value : '');

                if (!nome) {
                    showToast('Por favor, informe o Nome do Equipamento.', 'error');
                    if (inputNome) inputNome.focus();
                    return;
                }

                if (!categoria) {
                    showToast('Por favor, selecione a Categoria do Equipamento.', 'error');
                    if (selectCat) selectCat.focus();
                    return;
                }

                if (!empreendimento) {
                    showToast('Por favor, selecione o Empreendimento CDHU da qual o equipamento faz parte.', 'error');
                    if (selectEmp) selectEmp.focus();
                    return;
                }

                if (isNaN(lat) || isNaN(lng) || lat < -35 || lat > 5 || lng < -75 || lng > -30) {
                    showToast('Por favor, informe coordenadas validas para o equipamento.', 'error');
                    return;
                }

                let munName = 'Sao Paulo';
                let regName = 'Capital';
                if (state.rawEquipamentos && state.rawEquipamentos.features) {
                    const match = state.rawEquipamentos.features.find(f => f.properties && f.properties.nome_emp === empreendimento);
                    if (match && match.properties) {
                        if (match.properties.nm_mun) munName = match.properties.nm_mun;
                        if (match.properties.reg_cdhu) regName = match.properties.reg_cdhu;
                    }
                }

                const confirmed = await showConfirmDialog({
                    title: isEditing ? '<i class="fa-solid fa-pen-to-square" style="color: #38bdf8;"></i> Confirmar Alteracao de Equipamento' : '<i class="fa-solid fa-floppy-disk" style="color: #10b981;"></i> Confirmar Inclusao de Equipamento',
                    message: isEditing ? `Deseja realmente salvar as modificacoes no equipamento "${nome}"?` : `Deseja realmente cadastrar o novo equipamento "${nome}" na base da CDHU?`,
                    detailsHtml: `
                        <div><strong>Equipamento:</strong> ${nome}</div>
                        <div><strong>Categoria:</strong> ${categoria}</div>
                        <div><strong>Empreendimento CDHU:</strong> ${empreendimento}</div>
                        <div><strong>Municipio:</strong> ${munName} (Regional ${regName})</div>
                        <div><strong>Coordenadas:</strong> Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}</div>
                    `,
                    confirmText: isEditing ? 'Sim, Salvar Modificacoes' : 'Sim, Cadastrar Equipamento'
                });

                if (!confirmed) {
                    showToast('Operacao cancelada pelo usuario.', 'info');
                    return;
                }

                if (isEditing) {
                    const feat = state.rawEquipamentos.features.find(f => f.properties._uid === uid);
                    if (feat) {
                        feat.properties.nome_eqp = nome;
                        feat.properties.categoria = categoria;
                        feat.properties.nome_emp = empreendimento;
                        feat.properties.nm_mun = munName;
                        feat.properties.reg_cdhu = regName;
                        feat.geometry.coordinates = [lng, lat];
                        
                        persistEquipmentEdit(uid, feat.properties, [lng, lat]);
                    }
                    showToast(`Equipamento "${nome}" atualizado com sucesso!`, 'success');
                } else {
                    const newUid = `custom_${Date.now()}`;
                    const newFeature = {
                        type: "Feature",
                        geometry: {
                            type: "Point",
                            coordinates: [lng, lat]
                        },
                        properties: {
                            _uid: newUid,
                            nome_eqp: nome,
                            categoria: categoria,
                            nome_emp: empreendimento,
                            nm_mun: munName,
                            reg_cdhu: regName,
                            id_custom: newUid,
                            origem: "USUARIO",
                            dt_cadastro: new Date().toLocaleDateString('pt-BR')
                        }
                    };

                    if (!state.rawEquipamentos) state.rawEquipamentos = { type: "FeatureCollection", features: [] };
                    state.rawEquipamentos.features.push(newFeature);

                    persistEquipmentAdd(newFeature);
                    showToast(`Equipamento "${nome}" cadastrado e salvo com sucesso!`, 'success');
                }

                inputNome.value = '';
                if (inputAddress) inputAddress.value = '';
                if (addressResults) addressResults.style.display = 'none';
                modal.classList.remove('active');

                populateDropdowns();
                applyFilters();
                state.map.setView([lat, lng], 17);
            });
        }

        // Exportar GeoJSON Completo Atualizado
        if (btnExportGeojson) {
            btnExportGeojson.addEventListener('click', () => {
                if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;
                
                const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state.rawEquipamentos, null, 2));
                const downloadAnchor = document.createElement('a');
                downloadAnchor.setAttribute("href", dataStr);
                downloadAnchor.setAttribute("download", `equipamentos_cdhu_atualizado_${new Date().toISOString().slice(0,10)}.geojson`);
                document.body.appendChild(downloadAnchor);
                downloadAnchor.click();
                downloadAnchor.remove();

                showToast('Download da base GeoJSON atualizada concluido!', 'success');
            });
        }
    }

    // ==========================================================================
    // 9. CADASTRO DE NOVO EMPREENDIMENTO CDHU
    // ==========================================================================
    function openCreateEmpreendimentoModal() {
        const modal = document.getElementById('addEmpreendimentoModal');
        const inputNome = document.getElementById('addEmpNome');
        const inputMun = document.getElementById('addEmpMunicipio');
        const selectReg = document.getElementById('addEmpRegional');
        const inputRaio = document.getElementById('addEmpRaio');
        const inputLat = document.getElementById('addEmpLat');
        const inputLng = document.getElementById('addEmpLng');
        const inputAddress = document.getElementById('addEmpSearchAddress');

        if (inputNome) inputNome.value = '';
        if (inputMun) inputMun.value = '';
        if (selectReg) selectReg.value = '';
        if (inputRaio) inputRaio.value = '2500';
        if (inputLat) inputLat.value = '';
        if (inputLng) inputLng.value = '';
        if (inputAddress) inputAddress.value = '';

        if (modal) modal.classList.add('active');
    }

    function setupAddEmpreendimentoModal() {
        const modal = document.getElementById('addEmpreendimentoModal');
        const btnClose = document.getElementById('btnCloseAddEmpreendimento');
        const btnCancel = document.getElementById('btnCancelAddEmpreendimento');
        const btnSave = document.getElementById('btnSaveEmpreendimento');

        const inputNome = document.getElementById('addEmpNome');
        const inputMun = document.getElementById('addEmpMunicipio');
        const selectReg = document.getElementById('addEmpRegional');
        const inputRaio = document.getElementById('addEmpRaio');
        const inputLat = document.getElementById('addEmpLat');
        const inputLng = document.getElementById('addEmpLng');
        const inputAddress = document.getElementById('addEmpSearchAddress');
        const btnGeocode = document.getElementById('btnGeocodeEmpAddress');
        const addressResults = document.getElementById('addressResultsEmp');
        const btnPickMap = document.getElementById('btnPickEmpOnMap');
        const mapPickingBar = document.getElementById('mapPickingBar');

        if (!modal) return;

        const closeModal = () => {
            modal.classList.remove('active');
            if (addressResults) addressResults.style.display = 'none';
        };

        if (btnClose) btnClose.addEventListener('click', closeModal);
        if (btnCancel) btnCancel.addEventListener('click', closeModal);

        async function performEmpGeocoding() {
            const query = inputAddress ? inputAddress.value.trim() : '';
            if (!query) {
                showToast('Digite o endereco do empreendimento para buscar.', 'info');
                return;
            }

            btnGeocode.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Buscando...';
            btnGeocode.disabled = true;

            try {
                const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=br&q=${encodeURIComponent(query)}`;
                const response = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
                const results = await response.json();

                if (!results || results.length === 0) {
                    showToast('Nenhum local encontrado para este endereco.', 'info');
                    if (addressResults) addressResults.style.display = 'none';
                    return;
                }

                if (addressResults) {
                    addressResults.innerHTML = '';
                    results.forEach(res => {
                        const item = document.createElement('div');
                        item.className = 'address-result-item';
                        item.innerHTML = `
                            <i class="fa-solid fa-hotel" style="color: #f97316;"></i>
                            <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                <strong>${res.name || res.display_name.split(',')[0]}</strong>
                                <div style="font-size: 0.72rem; color: #94a3b8;">${res.display_name}</div>
                            </div>
                        `;

                        item.addEventListener('click', () => {
                            const lat = parseFloat(res.lat);
                            const lng = parseFloat(res.lon);

                            inputLat.value = lat.toFixed(5);
                            inputLng.value = lng.toFixed(5);
                            
                            if (res.address && (res.address.city || res.address.town || res.address.municipality)) {
                                if (inputMun && !inputMun.value) {
                                    inputMun.value = res.address.city || res.address.town || res.address.municipality;
                                }
                            }

                            addressResults.style.display = 'none';
                            showToast('Localizacao encontrada! Coordenadas preenchidas.', 'success');
                            state.map.setView([lat, lng], 16);
                            updatePickerMarkerPosition(lat, lng);
                        });

                        addressResults.appendChild(item);
                    });
                    addressResults.style.display = 'flex';
                }

            } catch (err) {
                console.error('[Geocoding Empreendimento]', err);
                showToast('Erro ao consultar servico de busca de endereco.', 'error');
            } finally {
                btnGeocode.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Buscar';
                btnGeocode.disabled = false;
            }
        }

        if (btnGeocode) btnGeocode.addEventListener('click', performEmpGeocoding);
        if (inputAddress) {
            inputAddress.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    performEmpGeocoding();
                }
            });
        }

        if (btnPickMap) {
            btnPickMap.addEventListener('click', () => {
                modal.classList.remove('active');
                state.pickingTargetType = 'EMPREENDIMENTO';
                if (mapPickingBar) {
                    mapPickingBar.querySelector('span').innerHTML = '<strong>Posicionamento de Empreendimento:</strong> Clique no mapa ou arraste o marcador para o centro do conjunto CDHU.';
                    mapPickingBar.style.display = 'flex';
                }
                state.pickingMode = true;

                let lat = parseFloat(inputLat.value);
                let lng = parseFloat(inputLng.value);

                if (isNaN(lat) || isNaN(lng)) {
                    const center = state.map.getCenter();
                    lat = center.lat;
                    lng = center.lng;
                    inputLat.value = lat.toFixed(5);
                    inputLng.value = lng.toFixed(5);
                }

                updatePickerMarkerPosition(lat, lng);
                state.map.setView([lat, lng], Math.max(state.map.getZoom(), 16));
                showToast('Ajuste o marcador laranja no ponto central do empreendimento CDHU.', 'info');
            });
        }

        if (btnSave) {
            btnSave.addEventListener('click', async () => {
                const nome = inputNome ? inputNome.value.trim() : '';
                const municipio = inputMun ? inputMun.value.trim() : '';
                const regional = selectReg ? selectReg.value : '';
                const raioMeters = parseFloat(inputRaio ? inputRaio.value : '2500') || 2500;
                const lat = parseFloat(inputLat ? inputLat.value : '');
                const lng = parseFloat(inputLng ? inputLng.value : '');

                if (!nome) {
                    showToast('Por favor, informe o Nome do Empreendimento.', 'error');
                    if (inputNome) inputNome.focus();
                    return;
                }

                if (!municipio) {
                    showToast('Por favor, informe o Municipio do Empreendimento.', 'error');
                    if (inputMun) inputMun.focus();
                    return;
                }

                if (!regional) {
                    showToast('Por favor, selecione a Regional CDHU.', 'error');
                    if (selectReg) selectReg.focus();
                    return;
                }

                if (isNaN(lat) || isNaN(lng) || lat < -35 || lat > 5 || lng < -75 || lng > -30) {
                    showToast('Por favor, informe coordenadas validas para o empreendimento.', 'error');
                    return;
                }

                const confirmed = await showConfirmDialog({
                    title: '<i class="fa-solid fa-hotel" style="color: #f97316;"></i> Confirmar Cadastro de Empreendimento',
                    message: `Deseja realmente cadastrar o novo empreendimento habitacional "${nome}" e gerar o buffer de entorno de ${(raioMeters/1000).toFixed(1)} km?`,
                    detailsHtml: `
                        <div><strong>Nome:</strong> ${nome}</div>
                        <div><strong>Municipio:</strong> ${municipio}</div>
                        <div><strong>Regional CDHU:</strong> ${regional}</div>
                        <div><strong>Raio do Entorno:</strong> ${raioMeters.toLocaleString('pt-BR')} metros (${(raioMeters/1000).toFixed(1)} km)</div>
                        <div><strong>Coordenadas Centrais:</strong> Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}</div>
                    `,
                    confirmText: 'Sim, Cadastrar Empreendimento',
                    confirmBtnClass: 'btn-primary'
                });

                if (!confirmed) {
                    showToast('Cadastro cancelado pelo usuario.', 'info');
                    return;
                }

                const pointFeature = {
                    type: "Feature",
                    properties: {
                        Name: nome,
                        Municipio: municipio,
                        Regional: regional,
                        Origem: "USUARIO",
                        dt_cadastro: new Date().toLocaleDateString('pt-BR')
                    },
                    geometry: {
                        type: "Point",
                        coordinates: [lng, lat, 0.0]
                    }
                };

                const bufferFeature = generateCircleBufferFeature(lat, lng, raioMeters, nome);

                if (!state.rawEmpreendimentos) state.rawEmpreendimentos = { type: "FeatureCollection", features: [] };
                state.rawEmpreendimentos.features.push(pointFeature);
                state.empreendimentoGeomMap.set(nome, pointFeature);

                if (!state.rawLimites) state.rawLimites = { type: "FeatureCollection", features: [] };
                state.rawLimites.features.push(bufferFeature);
                state.limiteGeomMap.set(nome, bufferFeature);

                persistEmpreendimentoAdd(pointFeature, bufferFeature);

                modal.classList.remove('active');
                showToast(`Empreendimento "${nome}" cadastrado com sucesso!`, 'success');

                populateDropdowns();
                populateAddEquipmentEmpreendimentos();
                renderEmpreendimentosMarkers();
                renderLimitesLayer();

                const selEmp = document.getElementById('selectEmpreendimento');
                if (selEmp) {
                    selEmp.value = nome;
                    selEmp.dispatchEvent(new Event('change'));
                }
            });
        }
    }

    function generateCircleBufferFeature(lat0, lng0, radiusMeters = 2500, name = '') {
        const coords = [];
        const numPoints = 64;
        const earthRadius = 6371000;
        const dLat = (radiusMeters / earthRadius) * (180 / Math.PI);
        const dLng = (radiusMeters / (earthRadius * Math.cos(lat0 * Math.PI / 180))) * (180 / Math.PI);

        for (let i = 0; i <= numPoints; i++) {
            const theta = (i / numPoints) * (2 * Math.PI);
            const lat = lat0 + dLat * Math.sin(theta);
            const lng = lng0 + dLng * Math.cos(theta);
            coords.push([parseFloat(lng.toFixed(6)), parseFloat(lat.toFixed(6)), 0.0]);
        }

        return {
            type: "Feature",
            properties: { Name: name },
            geometry: {
                type: "MultiLineString",
                coordinates: [coords]
            }
        };
    }

    function persistEmpreendimentoAdd(pointFeature, bufferFeature) {
        try {
            let customEmps = JSON.parse(localStorage.getItem('cdhu_custom_empreendimentos') || '[]');
            customEmps.push(pointFeature);
            localStorage.setItem('cdhu_custom_empreendimentos', JSON.stringify(customEmps));

            let customLims = JSON.parse(localStorage.getItem('cdhu_custom_limites') || '[]');
            customLims.push(bufferFeature);
            localStorage.setItem('cdhu_custom_limites', JSON.stringify(customLims));
        } catch (e) {}

        try {
            fetch('/api/salvar-empreendimento', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pointFeature, bufferFeature })
            }).catch(() => {});
        } catch (e) {}
    }

    function openEditEquipmentModal(uid) {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;
        const feat = state.rawEquipamentos.features.find(f => f.properties._uid === uid);
        if (!feat) return;

        const modal = document.getElementById('addEquipmentModal');
        const modalTitle = document.getElementById('addEqpModalTitle');
        const btnSave = document.getElementById('btnSaveEquipment');
        const inputUid = document.getElementById('addEqpUid');
        const inputNome = document.getElementById('addEqpNome');
        const selectCat = document.getElementById('addEqpCategoria');
        const selectEmp = document.getElementById('addEqpEmpreendimento');
        const inputLat = document.getElementById('addEqpLat');
        const inputLng = document.getElementById('addEqpLng');

        populateAddEquipmentEmpreendimentos();

        const props = feat.properties;
        const coords = feat.geometry.coordinates;

        if (inputUid) inputUid.value = uid;
        if (inputNome) inputNome.value = props.nome_eqp || '';
        if (selectCat) selectCat.value = props.categoria || '';
        if (selectEmp) selectEmp.value = props.nome_emp || '';
        if (inputLat) inputLat.value = coords[1].toFixed(5);
        if (inputLng) inputLng.value = coords[0].toFixed(5);

        if (modalTitle) modalTitle.innerHTML = `<i class="fa-solid fa-pen-to-square" style="color: #38bdf8;"></i> <span>Editar Equipamento: ${props.nome_eqp || 'Sem Nome'}</span>`;
        if (btnSave) btnSave.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar Modificacoes';

        modal.classList.add('active');
    }

    function startMoveEquipmentDirectly(uid) {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;
        const feat = state.rawEquipamentos.features.find(f => f.properties._uid === uid);
        if (!feat) return;

        const mapPickingBar = document.getElementById('mapPickingBar');
        const inputLat = document.getElementById('addEqpLat');
        const inputLng = document.getElementById('addEqpLng');

        state.movingTargetUid = uid;
        state.pickingTargetType = 'EQUIPMENT';
        state.pickingMode = true;

        const coords = feat.geometry.coordinates;
        if (inputLat) inputLat.value = coords[1].toFixed(5);
        if (inputLng) inputLng.value = coords[0].toFixed(5);

        if (mapPickingBar) {
            mapPickingBar.querySelector('span').innerHTML = `<strong>Movendo Equipamento:</strong> "${feat.properties.nome_eqp}". Arraste o marcador ou clique no mapa para a nova posicao.`;
            mapPickingBar.style.display = 'flex';
        }

        updatePickerMarkerPosition(coords[1], coords[0]);
        state.map.setView([coords[1], coords[0]], 17);
        showToast(`Modo de movimentacao ativo para "${feat.properties.nome_eqp}". Arraste o marcador amarelo para a nova posicao e confirme.`, 'info');
    }

    async function confirmDeleteEquipment(uid) {
        if (!state.rawEquipamentos || !state.rawEquipamentos.features) return;
        const feat = state.rawEquipamentos.features.find(f => f.properties._uid === uid);
        if (!feat) return;

        const props = feat.properties;
        const confirmed = await showConfirmDialog({
            title: '<i class="fa-solid fa-trash-can" style="color: #ef4444;"></i> Confirmar Exclusao de Equipamento',
            message: `Tem certeza que deseja excluir permanentemente o equipamento "${props.nome_eqp}"?`,
            detailsHtml: `
                <div><strong>Equipamento:</strong> ${props.nome_eqp}</div>
                <div><strong>Categoria:</strong> ${props.categoria}</div>
                <div><strong>Empreendimento CDHU:</strong> ${props.nome_emp}</div>
                <div><strong>Municipio:</strong> ${props.nm_mun || 'N/D'}</div>
            `,
            confirmText: 'Sim, Excluir Equipamento',
            confirmBtnClass: 'btn-header'
        });

        if (!confirmed) {
            showToast('Exclusao cancelada.', 'info');
            return;
        }

        state.rawEquipamentos.features = state.rawEquipamentos.features.filter(f => f.properties._uid !== uid);
        persistEquipmentDelete(uid, props, feat.geometry.coordinates);

        populateDropdowns();
        applyFilters();
        showToast(`Equipamento "${props.nome_eqp}" excluido com sucesso!`, 'success');
    }

    function updatePickerMarkerPosition(lat, lng) {
        const isEmp = state.pickingTargetType === 'EMPREENDIMENTO';
        const inputLat = document.getElementById(isEmp ? 'addEmpLat' : 'addEqpLat');
        const inputLng = document.getElementById(isEmp ? 'addEmpLng' : 'addEqpLng');

        if (inputLat) inputLat.value = lat.toFixed(5);
        if (inputLng) inputLng.value = lng.toFixed(5);

        const pickerIcon = L.divIcon({
            className: 'picker-marker-wrapper',
            html: `
                <div class="picker-marker-icon" style="width: 38px; height: 38px; ${isEmp ? 'background: linear-gradient(135deg, #f97316, #ea580c); box-shadow: 0 0 20px rgba(249, 115, 22, 0.9);' : ''}">
                    <i class="fa-solid ${isEmp ? 'fa-hotel' : 'fa-location-crosshairs'}" style="color: #ffffff; font-size: 18px;"></i>
                </div>
            `,
            iconSize: [38, 38],
            iconAnchor: [19, 19]
        });

        if (!state.pickerMarker) {
            state.pickerMarker = L.marker([lat, lng], {
                icon: pickerIcon,
                draggable: true,
                zIndexOffset: 3000
            }).addTo(state.map);

            state.pickerMarker.on('drag', (e) => {
                const pos = e.target.getLatLng();
                if (inputLat) inputLat.value = pos.lat.toFixed(5);
                if (inputLng) inputLng.value = pos.lng.toFixed(5);
            });

            state.pickerMarker.on('dragend', (e) => {
                const pos = e.target.getLatLng();
                if (inputLat) inputLat.value = pos.lat.toFixed(5);
                if (inputLng) inputLng.value = pos.lng.toFixed(5);
                showToast(`Posicao atualizada: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`, 'info');
            });
        } else {
            state.pickerMarker.setLatLng([lat, lng]);
            state.pickerMarker.setIcon(pickerIcon);
        }
    }

    // Persistencia Helpers
    function persistEquipmentAdd(newFeature) {
        try {
            let customList = JSON.parse(localStorage.getItem('cdhu_custom_equipamentos') || '[]');
            customList.push(newFeature);
            localStorage.setItem('cdhu_custom_equipamentos', JSON.stringify(customList));
        } catch (e) {}

        try {
            fetch('/api/salvar-equipamento', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(newFeature)
            }).catch(() => {});
        } catch (e) {}
    }

    function persistEquipmentEdit(uid, properties, coordinates) {
        try {
            let editedMap = JSON.parse(localStorage.getItem('cdhu_edited_equipamentos') || '{}');
            editedMap[uid] = { properties, coordinates };
            localStorage.setItem('cdhu_edited_equipamentos', JSON.stringify(editedMap));

            let customList = JSON.parse(localStorage.getItem('cdhu_custom_equipamentos') || '[]');
            const idx = customList.findIndex(f => f.properties && (f.properties._uid === uid || f.properties.id_custom === uid));
            if (idx !== -1) {
                customList[idx].properties = properties;
                customList[idx].geometry.coordinates = coordinates;
                localStorage.setItem('cdhu_custom_equipamentos', JSON.stringify(customList));
            }
        } catch (e) {}

        try {
            fetch('/api/editar-equipamento', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uid, properties, coordinates, original_nome: properties.nome_eqp, original_emp: properties.nome_emp })
            }).catch(() => {});
        } catch (e) {}
    }

    function persistEquipmentDelete(uid, properties, coordinates) {
        try {
            let deletedUids = JSON.parse(localStorage.getItem('cdhu_deleted_uids') || '[]');
            deletedUids.push(uid);
            localStorage.setItem('cdhu_deleted_uids', JSON.stringify(deletedUids));

            let customList = JSON.parse(localStorage.getItem('cdhu_custom_equipamentos') || '[]');
            customList = customList.filter(f => f.properties && f.properties._uid !== uid && f.properties.id_custom !== uid);
            localStorage.setItem('cdhu_custom_equipamentos', JSON.stringify(customList));

            let editedMap = JSON.parse(localStorage.getItem('cdhu_edited_equipamentos') || '{}');
            delete editedMap[uid];
            localStorage.setItem('cdhu_edited_equipamentos', JSON.stringify(editedMap));
        } catch (e) {}

        try {
            fetch('/api/excluir-equipamento', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uid, nome_eqp: properties.nome_eqp, nome_emp: properties.nome_emp, coordinates })
            }).catch(() => {});
        } catch (e) {}
    }

    // ==========================================================================
    // 10. EXPORTACAO DE MAPA EM ALTA RESOLUCAO (600 DPI / 1:1 ASPECT RATIO)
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
                if (state.rawEmpreendimentos) {
                    state.rawEmpreendimentos.features.forEach(f => {
                        if (f.properties && f.properties.Name) emps.add(f.properties.Name);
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

        const modal = document.getElementById('exportModal');
        if (modal) modal.classList.remove('active');

        showToast('Renderizando mapa cartografico em alta definicao (600 DPI)...', 'info');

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

        const exportFeatures = state.rawEquipamentos.features.filter(f => {
            const p = f.properties || {};
            if (targetMun !== 'ALL' && p.nm_mun !== targetMun) return false;
            if (targetEmp !== 'ALL' && p.nome_emp !== targetEmp) return false;
            if (!state.activeFilters.categories.has(p.categoria)) return false;
            return true;
        });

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

        populatePrintBottomSection(totalEquipamentos, categoryCounts, emps, empLabel, munLabel, regLabel);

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

        let targetBounds = null;
        if (targetEmp !== 'ALL') {
            const bufferFeat = state.limiteGeomMap.get(targetEmp);
            if (bufferFeat) {
                const bufferLayer = L.geoJSON(bufferFeat, {
                    style: {
                        color: '#f97316',
                        weight: 6,
                        dashArray: '12, 10',
                        fillColor: '#fdba74',
                        fillOpacity: 0.15
                    }
                }).addTo(offscreenMap);
                targetBounds = bufferLayer.getBounds();
            }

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

        if (targetBounds && targetBounds.isValid()) {
            offscreenMap.fitBounds(targetBounds, { padding: [25, 25], maxZoom: 18, animate: false });
        } else if (pointsGroup.getLayers().length > 0) {
            offscreenMap.fitBounds(pointsGroup.getBounds(), { padding: [35, 35], maxZoom: 18, animate: false });
        }

        offscreenMap.invalidateSize(false);

        await new Promise(r => setTimeout(r, 2600));

        let mapCanvas;
        try {
            mapCanvas = await html2canvas(offscreenContainer, {
                useCORS: true,
                allowTaint: false,
                scale: 1,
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

        offscreenMap.remove();
        offscreenContainer.innerHTML = '';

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

        try {
            const finalCanvas = await html2canvas(printLayout, {
                useCORS: true,
                scale: 1.5,
                width: 2970,
                height: 2100,
                logging: false
            });

            printLayout.style.display = 'none';
            mapContainer.innerHTML = '';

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

                <div class="print-col print-col-2">
                    <div class="print-card-title">
                        <span>Equipamentos por Categoria</span>
                        <span style="font-size:15px; font-weight:700; color:#567F84;">${totalEquipamentos} Mapeados</span>
                    </div>
                    <div class="print-category-grid-compact">
                        ${categoryListHtml}
                    </div>
                </div>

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
    // 11. LISTENERS E EVENTOS DO SISTEMA
    // ==========================================================================
    function setupEventListeners() {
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

        const selEmpreendimento = document.getElementById('selectEmpreendimento');
        if (selEmpreendimento) {
            selEmpreendimento.addEventListener('change', () => {
                state.activeFilters.empreendimento = selEmpreendimento.value;
                applyFilters();
                zoomToActiveEmpreendimento();
            });
        }

        const btnZoomEmp = document.getElementById('btnZoomEmp');
        if (btnZoomEmp) {
            btnZoomEmp.addEventListener('click', () => zoomToActiveEmpreendimento([20, 20]));
        }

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
                
                state.map.setView([-23.5505, -46.6333], 10);
                showToast('Filtros resetados para a visao consolidada.', 'info');
            });
        }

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

        const toggleClustering = document.getElementById('toggleClustering');
        if (toggleClustering) {
            toggleClustering.addEventListener('change', (e) => {
                state.activeFilters.clustering = e.target.checked;
                renderMarkers();
            });
        }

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

        document.querySelectorAll('.export-format-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.export-format-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
            });
        });

        if (btnConfirmExport) {
            btnConfirmExport.addEventListener('click', executeMapExport);
        }

        setupDragAndDrop();
    }

    // ==========================================================================
    // 12. DRAG & DROP DE CAMADAS DO USUARIO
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
    // 13. HELPER DE NOTIFICACAO (TOAST)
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