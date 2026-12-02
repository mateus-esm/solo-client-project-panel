import { Router, type IRouter, type Request, type Response } from "express";
import { Readable } from "stream";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { isAssignedHomologacaoPlantFile } from "../lib/homologacao-plant";
import { canClientAccessHomologacaoDocumentObject } from "../lib/homologacao-document-access";
import { resolvePortalSession } from "../lib/auth";
import { resolveAdminSession } from "../lib/adminAuth";
import { resolveInstallerSession, INSTALLER_COOKIE } from "../lib/installerAuth";
import {
  resolveHomologacaoSession,
  HOMOLOGACAO_COOKIE,
} from "../lib/homologacaoAuth";
import { db } from "@workspace/db";
import {
  documentsTable,
  servicesTable,
  serviceFilesTable,
  serviceReturnsTable,
  serviceReturnPhotosTable,
  installerTeamMembersTable,
  homologacaoProcessosTable,
  projectsTable,
  homologacaoProjectContractsTable,
  plantsTable,
} from "@workspace/db/schema";
import { eq, or, and, desc } from "drizzle-orm";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

// Checks whether the authenticated installer's team owns a file stored at the
// given URL: a service contract/comprovante for their team, or a member
// photo/ID document of their own account.
async function installerOwnsFile(
  accountId: number,
  teamName: string,
  fileUrl: string
): Promise<boolean> {
  const [svc] = await db
    .select({ id: servicesTable.id })
    .from(servicesTable)
    .where(
      and(
        or(
          and(
            eq(servicesTable.equipeExecucao, teamName),
            eq(servicesTable.propostaStatus, "rascunho"),
          ),
          and(
            eq(servicesTable.propostaEquipeContaId, accountId),
            eq(servicesTable.propostaStatus, "assinada"),
          ),
        ),
        or(eq(servicesTable.contratoUrl, fileUrl), eq(servicesTable.comprovanteUrl, fileUrl))
      )
    )
    .limit(1);
  if (svc) return true;
  const [serviceFile] = await db
    .select({ id: serviceFilesTable.id })
    .from(serviceFilesTable)
    .innerJoin(servicesTable, eq(serviceFilesTable.serviceId, servicesTable.id))
    .where(
      and(
        or(
          and(
            eq(servicesTable.equipeExecucao, teamName),
            eq(servicesTable.propostaStatus, "rascunho"),
          ),
          and(
            eq(servicesTable.propostaEquipeContaId, accountId),
            eq(servicesTable.propostaStatus, "assinada"),
          ),
        ),
        eq(serviceFilesTable.url, fileUrl),
      ),
    )
    .limit(1);
  if (serviceFile) return true;

  // Fotos de retornos atribuídos à própria equipe.
  const [returnPhoto] = await db
    .select({ id: serviceReturnPhotosTable.id })
    .from(serviceReturnPhotosTable)
    .innerJoin(serviceReturnsTable, eq(serviceReturnPhotosTable.returnId, serviceReturnsTable.id))
    .where(and(eq(serviceReturnsTable.accountId, accountId), eq(serviceReturnPhotosTable.url, fileUrl)))
    .limit(1);
  if (returnPhoto) return true;

  const [member] = await db
    .select({ id: installerTeamMembersTable.id })
    .from(installerTeamMembersTable)
    .where(
      and(
        eq(installerTeamMembersTable.accountId, accountId),
        or(
          eq(installerTeamMembersTable.photoUrl, fileUrl),
          eq(installerTeamMembersTable.docUrl, fileUrl)
        )
      )
    )
    .limit(1);
  return Boolean(member);
}

router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    const response = await objectStorageService.downloadObject(file);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const objectPath = `/objects/${wildcardPath}`;
    const fileUrl = `/api/storage${objectPath}`;

    let authorized = false;

    const viewToken = req.cookies?.solo_view_session;

    // A preview cookie takes precedence over the admin cookie so the client
    // portal cannot use the administrator's broader object-storage access.
    if (viewToken) {
      const session = await resolvePortalSession(req.cookies?.solo_session, viewToken);
      if (session) {
        const [docRecord] = await db
          .select({
            projectId: documentsTable.projectId,
            objectPath: documentsTable.objectPath,
            signatureStatus: documentsTable.signatureStatus,
            signatureReleasedAt: documentsTable.signatureReleasedAt,
            signatureResubmissionObjectPath: documentsTable.signatureResubmissionObjectPath,
          })
          .from(documentsTable)
          .where(or(
            eq(documentsTable.objectPath, objectPath),
            eq(documentsTable.signatureResubmissionObjectPath, objectPath),
          ))
          .limit(1);
        if (docRecord && docRecord.projectId === session.projectId) {
          authorized = canClientAccessHomologacaoDocumentObject({
            sessionProjectId: session.projectId,
            requestedObjectPath: objectPath,
            document: docRecord,
          });
        }
      }
    }

    // 1. Admin session: full access outside client preview.
    const adminToken = req.cookies?.solo_admin_session;
    if (!viewToken && adminToken && (await resolveAdminSession(adminToken))) {
      authorized = true;
    }

    // 2. Client session: only documents belonging to their own project.
    if (!authorized && !viewToken) {
      const sessionToken = req.cookies?.solo_session;
      if (sessionToken) {
        const session = await resolvePortalSession(sessionToken);
        if (session) {
          const [docRecord] = await db
            .select({
              projectId: documentsTable.projectId,
              objectPath: documentsTable.objectPath,
              signatureStatus: documentsTable.signatureStatus,
              signatureReleasedAt: documentsTable.signatureReleasedAt,
              signatureResubmissionObjectPath: documentsTable.signatureResubmissionObjectPath,
            })
            .from(documentsTable)
            .where(or(
              eq(documentsTable.objectPath, objectPath),
              eq(documentsTable.signatureResubmissionObjectPath, objectPath),
            ))
            .limit(1);
          if (docRecord && docRecord.projectId === session.projectId) {
            authorized = canClientAccessHomologacaoDocumentObject({
              sessionProjectId: session.projectId,
              requestedObjectPath: objectPath,
              document: docRecord,
            });
          }
        }
      }
    }

    // 3. Installer session: contracts/comprovantes of their team's services and
    //    their own team-member photos/documents.
    if (!authorized) {
      const installerToken = req.cookies?.[INSTALLER_COOKIE];
      if (installerToken) {
        const account = await resolveInstallerSession(installerToken);
        if (account && (await installerOwnsFile(account.accountId, account.teamName, fileUrl))) {
          authorized = true;
        }
      }
    }

    // 4. Homologação technician session: ART NF files and documents of projects
    //    assigned to them.
    if (!authorized) {
      const homologacaoToken = req.cookies?.[HOMOLOGACAO_COOKIE];
      if (homologacaoToken) {
        const tech = await resolveHomologacaoSession(homologacaoToken);
        if (tech) {
          const [nf] = await db
            .select({ projectId: homologacaoProcessosTable.projectId })
            .from(homologacaoProcessosTable)
            .innerJoin(
              projectsTable,
              eq(homologacaoProcessosTable.projectId, projectsTable.id)
            )
            .where(
              and(
                eq(homologacaoProcessosTable.artNfObjectPath, objectPath),
                eq(projectsTable.homologacaoTechnicianId, tech.technicianId)
              )
            )
            .limit(1);
          let projectId: number | null = nf?.projectId ?? null;
          let paymentReceiptAuthorized = false;
          if (!projectId) {
            const [paymentReceipt] = await db
              .select({ projectId: homologacaoProcessosTable.projectId })
              .from(homologacaoProcessosTable)
              .innerJoin(projectsTable, eq(homologacaoProcessosTable.projectId, projectsTable.id))
              .where(and(
                eq(homologacaoProcessosTable.comprovanteObjectPath, objectPath),
                eq(projectsTable.homologacaoTechnicianId, tech.technicianId),
              ))
              .limit(1);
            projectId = paymentReceipt?.projectId ?? null;
            paymentReceiptAuthorized = Boolean(paymentReceipt);
          }
          if (!projectId) {
            const [doc] = await db
              .select({ projectId: documentsTable.projectId })
              .from(documentsTable)
              .innerJoin(projectsTable, eq(documentsTable.projectId, projectsTable.id))
              .where(
                and(
                  or(
                    eq(documentsTable.objectPath, objectPath),
                    eq(documentsTable.signatureOriginalObjectPath, objectPath),
                    eq(documentsTable.signatureResubmissionObjectPath, objectPath),
                  ),
                  eq(projectsTable.homologacaoTechnicianId, tech.technicianId)
                )
              )
              .limit(1);
            projectId = doc?.projectId ?? null;
          }
          if (!authorized) {
            const [plantFile] = await db
              .select({
                projectId: plantsTable.projectId,
                assignedTechnicianId: projectsTable.homologacaoTechnicianId,
                fotoPadraoObjectPath: plantsTable.fotoPadraoObjectPath,
                fotoQuadroCasaObjectPath: plantsTable.fotoQuadroCasaObjectPath,
                fichaHomologacaoAnteriorObjectPath: plantsTable.fichaHomologacaoAnteriorObjectPath,
                propostaAnteriorObjectPath: plantsTable.propostaAnteriorObjectPath,
                listaMateriaisObjectPath: plantsTable.listaMateriaisObjectPath,
              })
              .from(plantsTable)
              .innerJoin(projectsTable, eq(plantsTable.projectId, projectsTable.id))
              .where(and(
                eq(projectsTable.homologacaoTechnicianId, tech.technicianId),
                or(
                  eq(plantsTable.fotoPadraoObjectPath, objectPath),
                  eq(plantsTable.fotoQuadroCasaObjectPath, objectPath),
                  eq(plantsTable.fichaHomologacaoAnteriorObjectPath, objectPath),
                  eq(plantsTable.propostaAnteriorObjectPath, objectPath),
                  eq(plantsTable.listaMateriaisObjectPath, objectPath),
                ),
              ))
              .limit(1);
            if (plantFile && isAssignedHomologacaoPlantFile({
              assignedTechnicianId: plantFile.assignedTechnicianId,
              sessionTechnicianId: tech.technicianId,
              requestedObjectPath: objectPath,
              storedObjectPaths: [
                plantFile.fotoPadraoObjectPath,
                plantFile.fotoQuadroCasaObjectPath,
                plantFile.fichaHomologacaoAnteriorObjectPath,
                plantFile.propostaAnteriorObjectPath,
                plantFile.listaMateriaisObjectPath,
              ],
            })) {
              projectId = plantFile.projectId;
              authorized = true;
            }
          }
          if (projectId) {
            const [latestContract] = await db
              .select({ status: homologacaoProjectContractsTable.status })
              .from(homologacaoProjectContractsTable)
              .where(and(
                eq(homologacaoProjectContractsTable.projectId, projectId),
                eq(homologacaoProjectContractsTable.technicianId, tech.technicianId),
              ))
              .orderBy(desc(homologacaoProjectContractsTable.id))
              .limit(1);
            if (latestContract?.status === "signed") authorized = true;
          }
          if (paymentReceiptAuthorized) authorized = true;
        }
      }
    }

    if (!authorized) {
      res.status(403).json({ error: "Acesso negado" });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, "Object not found");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
