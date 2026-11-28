import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import projectsRouter from "./projects";
import webhooksRouter from "./webhooks";
import salesRouter from "./sales";
import storageRouter from "./storage";
import chatRouter from "./chat";
import schedulingRouter from "./scheduling";
import adminRouter from "./admin";
import internalRouter from "./internal";
import homologacaoRouter from "./homologacao";
import installerRouter from "./installer";
import homologacaoGmailCallbackRouter from "./homologacao-gmail-callback";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(projectsRouter);
router.use(webhooksRouter);
router.use(salesRouter);
router.use(storageRouter);
router.use(chatRouter);
router.use(schedulingRouter);
router.use(adminRouter);
// OAuth state is one-time, short-lived, and validated by the callback handler;
// Google must be able to return here without an admin session cookie.
router.use(homologacaoGmailCallbackRouter);
router.use("/internal", internalRouter);
router.use(homologacaoRouter);
router.use(installerRouter);

export default router;
