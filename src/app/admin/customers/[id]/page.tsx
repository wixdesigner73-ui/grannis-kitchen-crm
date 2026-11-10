import { CustomerProfileView } from "@/components/customer-profile-view";
import { requirePermission } from "@/lib/dal";

export default async function CustomerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const { id } = await params;
  return <CustomerProfileView customerId={id} recordSaleHref={`/admin/sales/new?customer=${id}`} correctReturnTo={`/admin/customers/${id}`} />;
}
