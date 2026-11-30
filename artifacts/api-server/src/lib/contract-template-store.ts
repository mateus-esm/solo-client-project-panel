import { asc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { contractTemplatesTable } from "@workspace/db/schema";
import {
  CONTRACT_TEMPLATE_DEFINITIONS,
  type ContractTemplateCode,
} from "./service-proposal";

export async function seedContractTemplates(): Promise<void> {
  await db.insert(contractTemplatesTable).values(
    CONTRACT_TEMPLATE_DEFINITIONS.map((definition) => ({
      code: definition.code,
      name: definition.name,
      body: definition.body,
    })),
  ).onConflictDoNothing({ target: contractTemplatesTable.code });
}

export async function getContractTemplate(code: ContractTemplateCode) {
  await seedContractTemplates();
  const [template] = await db
    .select()
    .from(contractTemplatesTable)
    .where(eq(contractTemplatesTable.code, code))
    .limit(1);
  if (!template) throw new Error(`Modelo de contrato ${code} não encontrado.`);
  return template;
}

export async function listContractTemplates() {
  await seedContractTemplates();
  const rows = await db.select().from(contractTemplatesTable).orderBy(asc(contractTemplatesTable.id));
  return rows.map((row) => {
    const definition = CONTRACT_TEMPLATE_DEFINITIONS.find((item) => item.code === row.code);
    return {
      ...row,
      description: definition?.description ?? "",
      variables: definition?.variables ?? [],
      requiredTerms: definition?.requiredTerms ?? [],
    };
  });
}
