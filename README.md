<img width="1353" height="1301" alt="image" src="https://github.com/user-attachments/assets/be3a504c-e425-420f-bcd5-4c5d9862474d" />

# Painel Shopee Afiliados

Painel (Node/Express + HTML) com total de vendas, comissões a receber, cliques convertidos e listagem de vendas, usando o `conversionReport` da Open API de afiliados da Shopee.

## Rodando

```bash
npm install
npm start              # http://localhost:3000
```

Abra o painel e clique em **Credenciais da API** para informar o App ID e o Secret. Dá para salvar várias contas (ficam no `localStorage`) e alternar entre elas pelo seletor no cabeçalho.

Sem credenciais, o painel roda em **modo demonstração** lendo o `response.json`.

## Notas
- As credenciais são enviadas ao servidor local nos headers `X-Shopee-App-Id` / `X-Shopee-Secret`; o servidor assina cada chamada à Shopee.
- Autenticação: header `Authorization: SHA256 Credential=<AppId>, Timestamp=<ts>, Signature=<sha256(AppId+ts+payload+Secret)>`.
- O servidor percorre todas as páginas (`limit: 500` + `scrollId`) e guarda o resultado em cache por 5 min (botão **Atualizar** força nova consulta).
- A API só retorna conversões dos últimos ~3 meses.
- A Open API não expõe o total de cliques; o painel mostra os **cliques que converteram** (1 por conversão).
