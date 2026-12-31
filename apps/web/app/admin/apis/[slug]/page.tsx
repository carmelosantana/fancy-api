import { notFound } from "next/navigation";
import { describeApi, FancyError } from "@app/core";
import { ApiDetail } from "@/components/admin/ApiDetail";
import { AdminNav } from "@/components/NavBar";
import { requireAdminPage } from "@/lib/page";

export default async function ApiPage({ params }: { params: Promise<{ slug: string }> }) {
  const caller = await requireAdminPage();
  const { slug } = await params;
  const api = await describeApi(caller, { api: slug }).catch((error) => {
    if (error instanceof FancyError && error.code === "not_found") notFound();
    throw error;
  });
  return (
    <div>
      <AdminNav current="apis" />
      <ApiDetail api={api} />
    </div>
  );
}
