import { Router, type IRouter } from "express";
import projectsRouter from "./projects";
import servicesRouter from "./services";
import returnsRouter from "./returns";
import techniciansRouter from "./technicians";
import installersRouter from "./installers";
import procurementRouter from "./procurement";
import financeRouter from "./finance";
import clientsRouter from "./clients";
import plantsRouter from "./plants";
import migracaoRouter from "./migracao";
import stockRouter from "./stock";
import whatsappRouter from "./whatsapp";
import homologacaoGmailRouter from "./homologacao-gmail";
import homologacaoSignaturesRouter from "./homologacao-signatures";
import contractsRouter from "./contracts";
import concessionariasRouter from "./concessionarias";
import { indicacoesRouter } from "../sales";
import { requireAdmin } from "../../lib/adminAuth";

const router: IRouter = Router();

// The internal ERP reuses the existing admin session (cookie solo_admin_session).
router.use(requireAdmin);
router.use(projectsRouter);
router.use(servicesRouter);
router.use(returnsRouter);
router.use(techniciansRouter);
router.use(installersRouter);
router.use(procurementRouter);
router.use(financeRouter);
router.use(clientsRouter);
router.use(plantsRouter);
router.use(migracaoRouter);
router.use(stockRouter);
router.use(whatsappRouter);
router.use(homologacaoGmailRouter);
router.use(homologacaoSignaturesRouter);
router.use(contractsRouter);
router.use(concessionariasRouter);
router.use(indicacoesRouter);

export default router;
