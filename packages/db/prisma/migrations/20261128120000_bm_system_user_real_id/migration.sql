-- ID real del System User (el que muestra Configuración del negocio), distinto
-- del que devuelve /me con el token. Se trae de /{bm}/system_users o se escribe a mano.
ALTER TABLE "meta"."BusinessManager" ADD COLUMN IF NOT EXISTS "systemUserBmId" TEXT;
