import dynamic from "next/dynamic";
import Hero from "@/components/hero/Hero";
import About from "@/components/about/About";
import Expertise from "@/components/expertise/Expertise";
import Projects from "@/components/projects/Projects";

const AutomationSection = dynamic(() => import("@/components/automation/AutomationSection"));
const Experience = dynamic(() => import("@/components/experience/Experience"));
const Academic = dynamic(() => import("@/components/academic/Academic"));
const Certificates = dynamic(() => import("@/components/certificates/Certificates"));
const Services = dynamic(() => import("@/components/services/Services"));
const Contact = dynamic(() => import("@/components/contact/Contact"));
const Footer = dynamic(() => import("@/components/footer/Footer"));

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Hero />
      <About />
      <div className="cv-auto"><Expertise /></div>
      <div className="cv-auto"><Projects /></div>
      <div className="cv-auto"><AutomationSection /></div>
      <Experience />
      <Academic />
      <div className="cv-auto"><Certificates /></div>
      <div className="cv-auto"><Services /></div>
      <div className="cv-auto"><Contact /></div>
      <div className="cv-auto"><Footer /></div>
    </div>
  );
}
