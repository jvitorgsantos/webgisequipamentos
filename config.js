/**
 * Configuração Central do Geoportal WebGIS
 * Equipamentos Públicos no Entorno de Empreendimentos CDHU
 */

const CONFIG = {
    title: "WEBGIS CDHU",
    subtitle: "Equipamentos Públicos no Entorno dos Empreendimentos",
    organization: "CDHU / Consórcio Modelo Social",
    
    // Informações da última atualização
    lastUpdate: {
        date: "27/08/2026",
        description: "Diagnóstico consolidado de 28 empreendimentos e 1.799 equipamentos públicos únicos"
    },

    // Caminhos padrão dos arquivos de dados
    dataPath: {
        equipamentos: "./equipamentos_areas.geojson",
        empreendimentos: "./empreendimentos_cdhu.geojson",
        limitesAreas: "./limites_areas.geojson",
        regionais: "./regionais_cdhu.geojson",
        municipios: "./municipios_regional_cdhu.geojson"
    },

    // Configurações das 7 Categorias de Equipamentos
    categories: {
        "Saúde": {
            color: "#ef4444",       // Vermelho vibrante
            border: "#b91c1c",
            icon: "fa-kit-medical",
            label: "Saúde",
            desc: "UBS, UPA, Hospitais, Centros de Saúde, Ambulatórios, CAPS",
            badgeClass: "badge-saude"
        },
        "Escolas e Creches": {
            color: "#3b82f6",       // Azul vibrante
            border: "#1d4ed8",
            icon: "fa-graduation-cap",
            label: "Escolas e Creches",
            desc: "EMEB, Escolas Estaduais, Creches, Faculdades, Centros de Educação",
            badgeClass: "badge-educacao"
        },
        "Assistência Social": {
            color: "#f97316",       // Laranja
            border: "#c2410c",
            icon: "fa-hands-holding-child",
            label: "Assistência Social",
            desc: "CRAS, CREAS, Conselho Tutelar, CADÚNICO, Centros de Convivência",
            badgeClass: "badge-social"
        },
        "Serviços Públicos": {
            color: "#a855f7",       // Roxo
            border: "#7e22ce",
            icon: "fa-building-columns",
            label: "Serviços Públicos",
            desc: "Prefeituras, Secretarias, Correios, Delegacias, Bombeiros, Agências",
            badgeClass: "badge-servicos"
        },
        "Cultura, Esporte e Lazer": {
            color: "#10b981",       // Verde Esmeralda
            border: "#047857",
            icon: "fa-futbol",
            label: "Cultura, Esporte e Lazer",
            desc: "Parques, Ginásios, Quadras Poliesportivas, Praças, Centros Culturais",
            badgeClass: "badge-lazer"
        },
        "Transporte Ferroviário": {
            color: "#eab308",       // Amarelo Dourado
            border: "#a16207",
            icon: "fa-train",
            label: "Transporte Ferroviário",
            desc: "Estações de Trem CPTM e Metrô",
            badgeClass: "badge-ferrovia"
        },
        "Transporte Rodoviário": {
            color: "#06b6d4",       // Ciano Petróleo
            border: "#0e7490",
            icon: "fa-bus",
            label: "Transporte Rodoviário",
            desc: "Terminais Urbanos de Ônibus e Rodoviárias",
            badgeClass: "badge-rodoviario"
        }
    },

    // Mapas de Fundo (Base Maps)
    baseMaps: [
        {
            id: "satellite",
            name: "Satélite HD (Google)",
            url: "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
            attribution: "&copy; Google Maps",
            maxZoom: 20
        },
        {
            id: "light",
            name: "Mapa Claro (Positron)",
            url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
            attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
            maxZoom: 20
        },
        {
            id: "dark",
            name: "Mapa Escuro (Dark Matter)",
            url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
            attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
            maxZoom: 20
        },
        {
            id: "osm",
            name: "OpenStreetMap Padrão",
            url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
            attribution: "&copy; OpenStreetMap contributors",
            maxZoom: 19
        }
    ],

    // Estilos das Camadas de Referência
    layerStyles: {
        limitesAreas: {
            color: "#00d2d3",
            weight: 3,
            dashArray: "6, 6",
            fillColor: "#00d2d3",
            fillOpacity: 0.08
        },
        limiteAreaHighlight: {
            color: "#ff9f43",
            weight: 4,
            dashArray: "4, 4",
            fillColor: "#ff9f43",
            fillOpacity: 0.15
        },
        municipios: {
            color: "#64748b",
            weight: 1.5,
            dashArray: "3, 3",
            fillOpacity: 0
        },
        regionais: {
            color: "#94a3b8",
            weight: 2.5,
            fillOpacity: 0
        }
    }
};
