import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: "https://port-inky-psi.vercel.app",
      changeFrequency: "monthly",
      priority: 1,
    },
  ];
}
