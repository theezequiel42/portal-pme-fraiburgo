COPY (
  SELECT CASE WHEN received_at IS NULL THEN 'Não registrada (formato anterior)'
      ELSE to_char(received_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI:SS')
    END AS "Recebido em (Brasília)",
    group_label AS "Grupo de trabalho", objective AS "Objetivo", mode AS "Modalidade",
    strategy AS "Estratégia", problem AS "Problema", proposal AS "Proposta",
    justification AS "Justificativa", request_id AS "Protocolo"
  FROM pme.contributions
  ORDER BY received_at NULLS LAST, request_id
) TO STDOUT WITH (FORMAT csv, HEADER true);
