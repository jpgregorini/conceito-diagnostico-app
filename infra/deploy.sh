#!/usr/bin/env bash
# Fase 08 — publicação e rollback. Roda NA VPS, como o usuário de deploy.
#
#   bash deploy.sh publicar <diretorio-do-release>   # troca o link e confere
#   bash deploy.sh rollback [nome-do-release]        # volta (cronometrado)
#   bash deploy.sh listar                            # o que está no disco
#
# O deploy é a troca de UM link simbólico. Não existe janela em que o nginx
# serve meio arquivo: ou aponta para o release velho, ou para o novo. Enviar
# o arquivo por cima do que está no ar economizaria este script e daria, por
# alguns segundos, um HTML pela metade para quem recarregasse.
set -euo pipefail

DOMINIO="${DOMINIO:-appconceito.com.br}"
RAIZ="${RAIZ_APP:-/var/www/diagnostico}"
# URL_BASE e RECARREGAR existem para este script poder ser EXERCITADO fora da
# VPS — num contêiner, sem systemd e sem certificado. Script de deploy que só
# roda em produção é script que se descobre quebrado em produção. A verificação
# da fase 08 usa exatamente estas duas variáveis.
URL_BASE="${URL_BASE:-https://$DOMINIO}"
RECARREGAR="${RECARREGAR:-sudo systemctl reload nginx}"
# A conferência bate no PRÓPRIO nginx desta máquina, resolvendo o nome para
# 127.0.0.1 e mantendo o SNI e o certificado de verdade. É a diferença entre
# "o release está sendo servido" e "esta VPS consegue se alcançar pelo nome
# público" — a segunda depende de DNS e de a rede devolver o próprio IP, e
# falha por motivo que NÃO é o release. Desfazer uma publicação boa por causa
# disso seria pior que o problema.
RESOLVER="${RESOLVER---resolve $DOMINIO:443:127.0.0.1}"
RELEASES="$RAIZ/releases"
ATUAL="$RAIZ/current"
# Link que guarda para ONDE voltar. Sem ele, "o release anterior" viraria "o
# diretório mais recente que não é o atual" — e um publicar que falhou na
# conferência deixa no disco justamente um diretório mais recente e reprovado.
# Foi assim que o rollback, no teste, ofereceu voltar para o release quebrado.
ANTERIOR="$RAIZ/anterior"
MANTER=5

erro() { echo "ERRO: $*" >&2; exit 1; }

recarrega_nginx() { $RECARREGAR; }

# Confere o que o servidor ENTREGA, não o que está no disco. Link trocado com
# nginx servindo cache velho, ou permissão errada, só aparece assim.
# Devolve 1 em vez de abortar: quem chama precisa poder DESFAZER a troca antes
# de sair. Com `exit` aqui dentro, o rollback automático de cmd_publicar seria
# código morto — o script morreria com o release quebrado no ar.
confere_no_ar() {
  local esperado="$1" cod servido
  # shellcheck disable=SC2086
  cod="$(curl -o /dev/null -sw '%{http_code}' $RESOLVER "$URL_BASE/health" --max-time 15 || true)"
  if [[ "$cod" != "200" ]]; then echo "    /health respondeu $cod" >&2; return 1; fi
  # shellcheck disable=SC2086
  servido="$(curl -fsS --compressed --max-time 60 $RESOLVER "$URL_BASE/" | sha256sum | cut -d' ' -f1)" || return 1
  if [[ "$servido" != "$esperado" ]]; then
    echo "    o site entrega sha256 $servido, mas o release é $esperado" >&2; return 1
  fi
  echo "    conferido: o servidor entrega exatamente o arquivo do release"
}

# Depois de o release estar aprovado: o nome público leva a ESTA máquina? Só
# avisa — se o DNS ainda não propagou, o release continua bom e a publicação
# continua válida.
#
# Compara o conteúdo, não o código HTTP. Antes de o DNS ser apontado,
# appconceito.com.br respondia 200 numa página estacionada da hospedagem —
# inclusive em /health, que ali não existe. Um teste de status diria "responde"
# e estaria olhando para outro servidor.
confere_de_fora() {
  local publico
  publico="$(curl -fsS --compressed --max-time 60 "https://$DOMINIO/" 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
  if [[ "$publico" == "$1" ]]; then
    echo "    e pelo nome público também: https://$DOMINIO entrega este release"
  else
    echo "    AVISO: https://$DOMINIO NÃO entrega este release."
    echo "           Nesta máquina o site está de pé — o que falha é o caminho"
    echo "           até ela. DNS apontando para outro lugar (uma página"
    echo "           estacionada responde 200 e engana), certificado ou firewall."
    echo "           Confira de outro computador, não daqui."
  fi
}

comprime() {
  local dir="$1"
  gzip  -9 -kf "$dir/index.html"
  command -v brotli >/dev/null && brotli -q 11 -f -k "$dir/index.html" || true
  ls -l "$dir" | awk '{printf "    %-18s %s\n", $9, $5}' | grep index || true
}

troca_link() {
  # ln -sfn num link que já existe cria o link DENTRO do diretório apontado.
  # Criar ao lado e mover com -T é o que faz a troca ser uma operação só.
  local alvo="$1" link="${2:-$ATUAL}"
  ln -sfn "$alvo" "$link.novo"
  mv -Tf "$link.novo" "$link"
}

cmd_publicar() {
  local dir="${1:-}"
  [[ -n "$dir" ]] || erro "diga qual release publicar"
  [[ -f "$dir/index.html" ]] || erro "$dir não tem index.html"
  # Um index.html de 200 bytes é build quebrado, não release. O arquivo real
  # passa de 2 MB — 500 KB já é folga enorme para baixo.
  local tam; tam="$(stat -c%s "$dir/index.html")"
  [[ "$tam" -gt 500000 ]] || erro "index.html tem só $tam bytes; build quebrado não vai para o ar"

  echo "=== comprimindo"
  comprime "$dir"
  local sha; sha="$(sha256sum "$dir/index.html" | cut -d' ' -f1)"

  local anterior=""; [[ -L "$ATUAL" ]] && anterior="$(readlink -f "$ATUAL")"
  echo "=== trocando o link  ($(basename "${anterior:-nenhum}") -> $(basename "$dir"))"
  troca_link "$dir"
  recarrega_nginx

  if ! confere_no_ar "$sha"; then
    echo "!!! voltando para $anterior" >&2
    [[ -n "$anterior" ]] && { troca_link "$anterior"; recarrega_nginx; }
    exit 1
  fi

  # Só agora, com o release novo conferido no ar, o anterior vira o destino de
  # rollback. Marcar antes da conferência apontaria para um release reprovado.
  [[ -n "$anterior" ]] && troca_link "$anterior" "$ANTERIOR"

  confere_de_fora "$sha"

  echo "=== limpando releases antigos (mantendo $MANTER)"
  # shellcheck disable=SC2012
  ls -1dt "$RELEASES"/*/ 2>/dev/null | tail -n +$((MANTER + 1)) | while read -r velho; do
    [[ "$(readlink -f "$velho")" == "$(readlink -f "$ATUAL")" ]] && continue
    echo "    removendo $(basename "$velho")"; rm -rf "$velho"
  done
  echo "PUBLICADO: $(basename "$dir")"
}

cmd_rollback() {
  local destino="${1:-}"
  local atual; atual="$(readlink -f "$ATUAL")"
  if [[ -z "$destino" ]]; then
    [[ -L "$ANTERIOR" ]] || erro "não há release anterior registrado (este é o primeiro deploy?)"
    destino="$(readlink -f "$ANTERIOR")"
  else
    destino="$RELEASES/$destino"
  fi
  [[ -n "$destino" && -f "$destino/index.html" ]] || erro "não achei o release '$destino' para voltar"
  [[ "$destino" != "$atual" ]] || erro "o release anterior registrado é o que já está no ar"

  # Cronometrado porque o critério de saída da fase pede o número, e porque
  # "dá para voltar rápido" só vira decisão de verdade quando é um número.
  local t0 t1; t0="$(date +%s)"
  echo "=== rollback: $(basename "$atual") -> $(basename "$destino")"
  troca_link "$destino"
  recarrega_nginx
  confere_no_ar "$(sha256sum "$destino/index.html" | cut -d' ' -f1)" \
    || erro "o rollback subiu, mas o servidor não entregou o release anterior"
  # Quem voltou passa a ser o destino de rollback do rollback — dá para ir e
  # voltar sem editar link na mão no meio do problema.
  troca_link "$atual" "$ANTERIOR"
  t1="$(date +%s)"
  echo "ROLLBACK CONCLUÍDO em $((t1 - t0))s"
}

cmd_listar() {
  local atual="" ant=""
  [[ -L "$ATUAL" ]] && atual="$(readlink -f "$ATUAL")"
  [[ -L "$ANTERIOR" ]] && ant="$(readlink -f "$ANTERIOR")"
  echo "-> no ar   <- destino do rollback"
  for d in $(ls -1dt "$RELEASES"/*/ 2>/dev/null); do
    local marca="  "
    [[ "$(readlink -f "$d")" == "$ant" ]] && marca="<-"
    [[ "$(readlink -f "$d")" == "$atual" ]] && marca="->"
    printf "%s %-28s %s\n" "$marca" "$(basename "$d")" "$(date -r "$d" '+%d/%m/%Y %H:%M')"
  done
}

case "${1:-}" in
  publicar) shift; cmd_publicar "$@" ;;
  rollback) shift; cmd_rollback "$@" ;;
  listar)   cmd_listar ;;
  *) echo "uso: deploy.sh publicar <dir> | rollback [release] | listar" >&2; exit 2 ;;
esac
