import { Router, type IRouter } from "express";
import { completeGmailAuthorization } from "../lib/homologacao-gmail-oauth";
import { getPortalUrl } from "../lib/messaging";

const router: IRouter = Router();

router.get("/internal/homologacao/gmail/callback", async (req, res) => {
  const redirect = (result: string) => {
    const url = new URL("/interno/homologacao", getPortalUrl());
    url.searchParams.set("gmail", result);
    res.redirect(302, url.toString());
  };
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (req.query.error) {
    redirect("denied");
    return;
  }
  if (!code || !state) {
    redirect("invalid");
    return;
  }
  try {
    await completeGmailAuthorization(code, state);
    redirect("connected");
  } catch {
    redirect("failed");
  }
});

export default router;
