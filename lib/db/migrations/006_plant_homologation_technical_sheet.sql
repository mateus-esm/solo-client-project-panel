-- Technical plant details and private supporting files for homologation.
ALTER TABLE plants ADD COLUMN IF NOT EXISTS disjuntor text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS padrao_entrada_enel text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS distancia_ate_padrao_m real;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS foto_padrao_object_path text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS foto_quadro_casa_object_path text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS observacoes_tecnicas_fechamento text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS is_expansao boolean NOT NULL DEFAULT false;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS equipamentos_existentes text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS ficha_homologacao_anterior_object_path text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS proposta_anterior_object_path text;
ALTER TABLE plants ADD COLUMN IF NOT EXISTS lista_materiais_object_path text;
