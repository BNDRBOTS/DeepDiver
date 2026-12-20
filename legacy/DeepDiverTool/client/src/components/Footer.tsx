export default function Footer() {
  const currentYear = new Date().getFullYear();
  
  return (
    <footer className="mt-16 mb-6 backdrop-blur-md bg-black/20 border border-gray-800 rounded-2xl p-6 text-center relative overflow-hidden">
      {/* Subtle glow effects */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[200px] h-[50px] bg-[#c71585] opacity-5 blur-[80px] rounded-full"></div>
      </div>
      
      {/* Top edge glow */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[40%] h-[1px] bg-gray-700 blur-[1px]"></div>
      
      <div className="relative">
        <p className="mb-4 text-sm text-gray-400">© {currentYear} DeepDiver AI Research Assistant. All rights reserved.</p>
        <div className="flex justify-center space-x-6">
          <a 
            href="#" 
            className="text-sm text-gray-400 hover:text-[#c71585] transition-colors duration-300 relative group"
          >
            <span>Privacy Policy</span>
            <span className="absolute -bottom-1 left-0 w-0 h-[1px] bg-[#c71585] group-hover:w-full transition-all duration-300"></span>
          </a>
          <a 
            href="#" 
            className="text-sm text-gray-400 hover:text-[#c71585] transition-colors duration-300 relative group"
          >
            <span>Terms of Service</span>
            <span className="absolute -bottom-1 left-0 w-0 h-[1px] bg-[#c71585] group-hover:w-full transition-all duration-300"></span>
          </a>
          <a 
            href="#" 
            className="text-sm text-gray-400 hover:text-[#c71585] transition-colors duration-300 relative group"
          >
            <span>Contact</span>
            <span className="absolute -bottom-1 left-0 w-0 h-[1px] bg-[#c71585] group-hover:w-full transition-all duration-300"></span>
          </a>
        </div>
      </div>
    </footer>
  );
}
