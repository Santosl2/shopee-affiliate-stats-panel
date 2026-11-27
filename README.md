<img width="1353" height="1301" alt="image" src="https://github.com/user-attachments/assets/be3a504c-e425-420f-bcd5-4c5d9862474d" />

# Painel Shopee Afiliados

Painel (Node/Express + HTML) com total de vendas, comissões a receber, cliques convertidos e listagem de vendas, usando o `conversionReport` da Open API de afiliados da Shopee.

## Rodando

```bash
npm install
npm start              # http://localhost:3000
```

Abra o painel e clique em **Credenciais da API** para informar o App ID, o Secret e (opcional) o **ADS Account ID** da conta de anúncios da Meta. Dá para salvar várias contas (ficam no `localStorage`) e alternar entre elas pelo seletor no cabeçalho.

A conta e o período selecionados ficam na URL (`?account=<id>&range=30d` ou `?account=<id>&start=YYYY-MM-DD&end=YYYY-MM-DD`; `account=demo` para o modo demonstração). Assim cada aba mantém o seu cliente ao recarregar. Sem `?account=`, usa a última conta usada.

Sem credenciais, o painel roda em **modo demonstração** lendo o `response.json`.

## Meta Ads (ROAS, ROI, CPA)

1. **Gere o token** em `https://developers.facebook.com/apps/<app_id>/use_cases/customize/tools/?use_case_enum=MARKETING_API_ADS_MANAGEMENT` (troque `<app_id>` pelo ID do seu app da Meta). O token precisa da permissão `ads_read` nas contas de anúncio.
2. **Confira o token** (permissões, contas e validade) no [Depurador de token de acesso](https://developers.facebook.com/tools/debug/accesstoken/).
3. Coloque o token em `META_ACCESS_TOKEN` no `.env` e reinicie o servidor.
4. No painel, informe o **ADS Account ID** na conta (em **Credenciais da API**).

O servidor busca o investimento diário em `GET /act_<id>/insights` e calcula:

- **Lucro** = comissão com hub − investimento
- **ROAS** = comissão com hub ÷ investimento (o rodapé mostra também vendas ÷ investimento)
- **ROI** = (comissão com hub − investimento) ÷ investimento
- **CPA** = investimento ÷ pedidos · **CPC** = investimento ÷ cliques no link

A comissão considera só itens pendentes e concluídos. O investimento é o da conta de anúncios inteira (todas as campanhas, inclusive pausadas) e usa o fuso da conta de anúncios; as vendas usam o horário de Brasília. Se a Meta falhar, o relatório da Shopee continua aparecendo, com um aviso.

## Notas
- As credenciais são enviadas ao servidor local nos headers `X-Shopee-App-Id` / `X-Shopee-Secret`; o servidor assina cada chamada à Shopee.
- Autenticação: header `Authorization: SHA256 Credential=<AppId>, Timestamp=<ts>, Signature=<sha256(AppId+ts+payload+Secret)>`.
- O servidor percorre todas as páginas (`limit: 500` + `scrollId`) e guarda o resultado em cache por 5 min (botão **Atualizar** força nova consulta).
- A API só retorna conversões dos últimos ~3 meses.
- A Open API não expõe o total de cliques; o painel mostra os **cliques que converteram** (1 por conversão).
