import http.server
import socketserver
import webbrowser
import os
import sys
import json

PORT = 8000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

class WebGISHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        # Desabilita cache para garantir leitura em tempo real do CSV e GeoJSON
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def guess_type(self, path):
        if path.endswith('.geojson'):
            return 'application/geo+json'
        if path.endswith('.csv'):
            return 'text/csv; charset=utf-8'
        return super().guess_type(path)

    def do_POST(self):
        if self.path in ['/api/salvar-equipamento', '/api/atualizar-base', '/api/excluir-equipamento', '/api/editar-equipamento']:
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                post_data = self.rfile.read(content_length)
                payload = json.loads(post_data.decode('utf-8'))
                geojson_path = os.path.join(DIRECTORY, 'equipamentos_areas.geojson')

                if os.path.exists(geojson_path):
                    with open(geojson_path, 'r', encoding='utf-8') as f:
                        data = json.load(f)

                    if self.path == '/api/salvar-equipamento':
                        data['features'].append(payload)
                        msg = 'Equipamento salvo com sucesso!'
                    elif self.path == '/api/atualizar-base':
                        if isinstance(payload, dict) and 'features' in payload:
                            data['features'] = payload['features']
                        elif isinstance(payload, list):
                            data['features'] = payload
                        msg = 'Base completa atualizada!'
                    elif self.path == '/api/excluir-equipamento':
                        target_uid = payload.get('uid')
                        target_nome = payload.get('nome_eqp')
                        target_emp = payload.get('nome_emp')
                        target_coords = payload.get('coordinates')
                        
                        filtered = []
                        removed = False
                        for f in data.get('features', []):
                            is_match = False
                            props = f.get('properties', {})
                            if target_uid and props.get('id_custom') == target_uid:
                                is_match = True
                            elif target_nome and target_emp and props.get('nome_eqp') == target_nome and props.get('nome_emp') == target_emp:
                                if target_coords and 'coordinates' in f.get('geometry', {}):
                                    c = f['geometry']['coordinates']
                                    if abs(c[0] - target_coords[0]) < 0.0001 and abs(c[1] - target_coords[1]) < 0.0001:
                                        is_match = True
                                else:
                                    is_match = True
                            
                            if is_match and not removed:
                                removed = True
                            else:
                                filtered.append(f)
                        data['features'] = filtered
                        msg = 'Equipamento excluido com sucesso!'
                    elif self.path == '/api/editar-equipamento':
                        target_uid = payload.get('uid')
                        orig_nome = payload.get('original_nome')
                        orig_emp = payload.get('original_emp')
                        updated_props = payload.get('properties', {})
                        updated_coords = payload.get('coordinates')

                        updated = False
                        for f in data.get('features', []):
                            props = f.get('properties', {})
                            is_match = False
                            if target_uid and props.get('id_custom') == target_uid:
                                is_match = True
                            elif orig_nome and orig_emp and props.get('nome_eqp') == orig_nome and props.get('nome_emp') == orig_emp:
                                is_match = True
                            
                            if is_match and not updated:
                                props.update(updated_props)
                                if updated_coords:
                                    f['geometry']['coordinates'] = updated_coords
                                updated = True

                        msg = 'Equipamento atualizado com sucesso!'

                    with open(geojson_path, 'w', encoding='utf-8') as f:
                        json.dump(data, f, ensure_ascii=False, indent=2)

                    response = json.dumps({'success': True, 'message': msg, 'total': len(data.get('features', []))}).encode('utf-8')
                    self.send_response(200)
                else:
                    response = json.dumps({'success': False, 'message': 'Arquivo equipamentos_areas.geojson nao encontrado'}).encode('utf-8')
                    self.send_response(404)
            except Exception as e:
                response = json.dumps({'success': False, 'message': str(e)}).encode('utf-8')
                self.send_response(500)

            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)
            return

        if self.path == '/api/salvar-empreendimento':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                post_data = self.rfile.read(content_length)
                payload = json.loads(post_data.decode('utf-8'))

                point_feat = payload.get('pointFeature')
                buffer_feat = payload.get('bufferFeature')

                emp_path = os.path.join(DIRECTORY, 'empreendimentos_cdhu.geojson')
                lim_path = os.path.join(DIRECTORY, 'limites_areas.geojson')

                if os.path.exists(emp_path) and point_feat:
                    with open(emp_path, 'r', encoding='utf-8') as f:
                        emp_data = json.load(f)
                    emp_data['features'].append(point_feat)
                    with open(emp_path, 'w', encoding='utf-8') as f:
                        json.dump(emp_data, f, ensure_ascii=False, indent=2)

                if os.path.exists(lim_path) and buffer_feat:
                    with open(lim_path, 'r', encoding='utf-8') as f:
                        lim_data = json.load(f)
                    lim_data['features'].append(buffer_feat)
                    with open(lim_path, 'w', encoding='utf-8') as f:
                        json.dump(lim_data, f, ensure_ascii=False, indent=2)

                response = json.dumps({'success': True, 'message': 'Empreendimento e buffer salvos com sucesso!'}).encode('utf-8')
                self.send_response(200)
            except Exception as e:
                response = json.dumps({'success': False, 'message': str(e)}).encode('utf-8')
                self.send_response(500)

            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)
            return
        super().do_POST()

print(f"===========================================================", flush=True)
print(f"   GEOPORTAL URBANISTICO - BANCO DE DADOS SP", flush=True)
print(f"===========================================================", flush=True)
print(f" Servidor HTTP iniciado em: http://localhost:{PORT}", flush=True)
print(f" Servindo pasta: {DIRECTORY}", flush=True)
print(f" Pressione Ctrl+C para encerrar o servidor.", flush=True)
print(f"===========================================================\n", flush=True)

url = f"http://localhost:{PORT}/index.html"
webbrowser.open(url)

with socketserver.TCPServer(("", PORT), WebGISHandler) as httpd:
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado pelo usuario.")
        sys.exit(0)
