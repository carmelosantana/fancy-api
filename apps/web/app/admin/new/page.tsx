import { NewApiForm } from "@/components/admin/NewApiForm";
import { AdminNav } from "@/components/NavBar";
import { requireAdminPage } from "@/lib/page";

export default async function NewApiPage() {
  await requireAdminPage();
  return (
    <div>
      <AdminNav />
      <NewApiForm />
    </div>
  );
}
